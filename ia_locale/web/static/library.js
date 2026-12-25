'use strict';
/* Gerviso — library.js */
const Notes = {
  scope: null, scopedMemory:null, scopeSequence:0,
  editing: null,                 // id della nota in modifica (null = nuova nota)

  state() {
    return (this.scope ? this.scopedMemory : App.state.memory) || {notes: [], active_count: 0, active_tokens: 0, max_notes: 300, max_chars: 1000};
  },

  open() { this.scope=null; this.scopedMemory=null; this.scopeSequence++; this.fillScopes(); this.cancelEdit(); this.render(); },
  fillScopes(){const el=$('#noteScope');if(!el)return;const projects=App.state.projects||[];$('#noteScopeGroup').hidden=!projects.length;el.innerHTML='<option value="">Memoria globale</option>'+projects.map(p=>`<option value="${p.id}">${Utils.esc(p.name)}</option>`).join('');el.value=this.scope?String(this.scope):'';},
  url(path='/api/memory', scope=this.scope){return path+(scope?`?project_id=${scope}`:'');},
  async selectScope(value){const id=Number(value)||null, sequence=++this.scopeSequence;try{const data=await Net.get(this.url('/api/memory',id));if(sequence!==this.scopeSequence)return;this.scope=id;this.scopedMemory=id?data:null;if(!id)App.state.memory=data;this.fillScopes();this.cancelEdit();this.render();}catch(e){Toast.show(e.message,'error');this.fillScopes();}},

  render() {
    const m = this.state(), limit = Projects.get(this.scope)?.parameters?.num_ctx || App.state.settings.num_ctx || 8192;
    const pct = m.active_tokens * 100 / limit, heavy = pct >= 10;
    const sum = $('#noteSummary');
    if (!m.active_count) sum.textContent = 'Nessuna nota attiva: l’IA parte senza memoria personale.';
    else {
      const share = pct < 1 ? 'meno dell’1%' : `il ${Math.round(pct)}%`;
      sum.textContent = `${m.active_count} ${m.active_count === 1 ? 'nota attiva' : 'note attive'}: circa ${Utils.fmt(m.active_tokens)} token se incluse tutte (compresa l’introduzione fissa), ${share} del contesto (${Utils.fmt(limit)}).` +
        (heavy ? ' Sono molte: disattiva o accorcia le meno utili.' : '');
    }
    sum.className = 'note-summary' + (heavy ? ' warn' : '');
    const q=($('#noteSearch').value||'').trim().toLocaleLowerCase(), cat=$('#noteFilter').value;
    const filtered=m.notes.filter(n=>(!cat||cat===(n.category||'Generale'))&&(!q||n.text.toLocaleLowerCase().includes(q)));
    $('#noteProposals').innerHTML=(m.proposals||[]).map(n=>`<div class="memory-proposal"><strong>Proposta di memoria</strong><textarea class="form-textarea" id="proposal-${n.id}">${Utils.esc(n.text)}</textarea><div><button class="btn btn-secondary" onclick="Notes.resolve(${n.id},false)">Ignora</button> <button class="btn btn-primary" onclick="Notes.resolve(${n.id},true)">Salva ricordo</button></div></div>`).join('');
    $('#noteList').innerHTML = filtered.length ? filtered.map(n => `
      <div class="mrow note-row${n.enabled ? '' : ' off'}">
        <input type="checkbox" class="note-toggle" ${n.enabled ? 'checked' : ''} title="${n.enabled ? 'Attiva: clic per disattivare' : 'Disattivata: clic per attivare'}" data-id="${n.id}" onchange="Notes.toggle(Number(this.dataset.id), this.checked)">
        <div class="mrow-main">
          <div class="note-text">${Utils.esc(n.text)}</div><span class="note-category">${Utils.esc(n.category||'Generale')}${n.priority?' · Prioritario':''}</span>
          <div class="mrow-sub"><span>circa ${Utils.fmt(n.tokens)} token</span>${n.enabled ? '' : '<span>disattivata</span>'}</div>
        </div>
        <button class="icon-btn" title="${n.priority?'Rimuovi priorità':'Fissa ricordo'}" aria-pressed="${!!n.priority}" onclick="Notes.priority(${n.id},${!n.priority})">${svg('pin',15)}</button>
        <button class="icon-btn" title="Modifica" data-id="${n.id}" onclick="Notes.edit(Number(this.dataset.id))">${svg('edit', 15)}</button>
        <button class="icon-btn" title="Elimina" data-id="${n.id}" onclick="Notes.remove(Number(this.dataset.id))">${svg('trash', 15)}</button>
      </div>`).join('') : `<div class="empty-note">${m.notes.length?'Nessun ricordo corrispondente.':'Nessuna nota. Scrivine una qui sotto.'}</div>`;
    this.updateCount();
    $('#noteSave').disabled = !this.editing && m.notes.length >= m.max_notes;
    $('#noteInput').maxLength = m.max_chars;
  },

  updateCount() {
    const m = this.state(), text = $('#noteInput').value;
    $('#noteCount').textContent = `${text.length} / ${m.max_chars} caratteri, circa ${Utils.estimateTokens(text)} token` +
      (this.editing === null && m.notes.length >= m.max_notes ? `. Hai raggiunto il limite di ${m.max_notes} note: eliminane qualcuna.` : '');
  },

  apply(r) {
    const scope=r.project_id??null;
    if(scope===null)App.state.memory=r;
    if(scope!==this.scope)return;
    if(scope!==null)this.scopedMemory=r;
    this.render();
    this.refreshContext();
  },

  // L'indicatore del contesto in basso deve contare subito le note, senza ricaricare i messaggi
  async refreshContext() {
    const st = App.state;
    if (!st.streaming && st.current && st.current.id) {
      const id=st.current.id, chat=st.current, model=UI.selectedModel(), seq=Workspace.modelSeq;
      try { const r=await Net.get(`/api/conversations/${id}?model=${encodeURIComponent(model)}`); if(st.current===chat&&UI.selectedModel()===model&&Workspace.modelSeq===seq&&!st.streaming)st.context=r.context; } catch (e) { /* resta la stima */ }
    }
    UI.updateContext();
  },

  async save() {
    const input = $('#noteInput'), editing = this.editing;
    if (!input.value.trim()) { Toast.show('La nota non può essere vuota.', 'warn'); return; }
    try {
      const payload={text:input.value,category:$("#noteCategory").value,priority:$("#notePriority").checked};
      const r = editing === null ? await Net.post(this.url(), payload)
                                 : await Net.put(this.url(`/api/memory/${editing}`), payload);
      this.cancelEdit();
      this.apply(r);
    } catch (e) { Toast.show(e.message, 'error', 5000); return; }
    Toast.show(editing === null ? 'Nota aggiunta' : 'Nota salvata', 'success');
  },

  edit(id) {
    const note = this.state().notes.find(n => n.id === id);
    if (!note) return;
    this.editing = id;
    $('#noteInput').value = note.text; $('#noteCategory').value=note.category||'Generale'; $('#notePriority').checked=!!note.priority;
    $('#noteLabel').textContent = 'Modifica nota';
    $('#noteSave').textContent = 'Salva modifica';
    $('#noteCancel').style.display = '';
    this.render();
    $('#noteInput').focus();
  },

  cancelEdit() {
    this.editing = null;
    $('#noteInput').value = ''; $('#noteCategory').value='Generale'; $('#notePriority').checked=false;
    $('#noteLabel').textContent = 'Nuova nota';
    $('#noteSave').textContent = 'Aggiungi nota';
    $('#noteCancel').style.display = 'none';
    this.updateCount();
  },

  async priority(id, priority) { try {this.apply(await Net.put(this.url(`/api/memory/${id}`),{priority}));} catch(e){Toast.show(e.message,'error');} },
  async resolve(id,accept) { try {this.apply(await Net.post(this.url(`/api/memory/proposals/${id}`),{accept,text:accept?$(`#proposal-${id}`).value:undefined}));} catch(e){Toast.show(e.message,'error');} },
  async toggle(id, enabled) {
    try { this.apply(await Net.put(this.url(`/api/memory/${id}`), {enabled})); }
    catch (e) { Toast.show(e.message, 'error'); this.render(); }
  },

  async remove(id) {
    const note = this.state().notes.find(n => n.id === id);
    if (!note) return;
    if (!await Dialog.confirm('Elimina nota', `Eliminare questa nota? «${note.text}»`, 'Elimina', true)) return;
    try {
      const r = await Net.del(this.url(`/api/memory/${id}`));
      if (this.editing === id) this.cancelEdit();
      this.apply(r);
    } catch (e) { Toast.show(e.message, 'error'); }
  }
};

/* ============================================================
   PROMPT: menu «/» nella casella di scrittura e libreria (Impostazioni > Prompt)
   Un prompt non viene mandato: si inserisce nella casella, così si può completare prima di inviare.
   ============================================================ */
const Slash = {
  el: null, flat: [], index: 0, lastQuery: null,
  section: null,                      // null = elenco delle sezioni; altrimenti l'id della sezione aperta
  dismissed: null,                    // testo della casella quando è stato chiuso con Esc: non riapro finché non cambia

  isOpen() { return !!this.el; },

  /* ---- le sezioni: ognuna sa dare i suoi gruppi di voci per una ricerca (q vuota = tutto) ---- */
  sections() {
    const st = App.state;
    const preview = t => { const x = String(t || '').replace(/\s+/g, ' ').trim(); return x.length > 110 ? x.slice(0, 110) + '…' : x; };
    return [
      {id: 'prompt', name: 'Prompt', desc: 'Richieste già pronte da completare e inviare', count: st.prompts.items.length,
       groups: q => {
         if (!st.prompts.items.length && !q) {
           return [{name: 'Prompt', items: [{title: 'Nessun prompt: scrivi il primo…', sub: 'Si creano in Impostazioni > Prompt',
                                              run: () => { this.finish(); Modals.openSettings('prompts'); }}]}];
         }
         return Utils.promptSections(st.prompts.items, q, st.prompts.categories).map(sec => ({
           name: sec.name, items: sec.items.map(p => ({
             title: p.title, sub: preview(p.text), star: p.favorite, tag: p.category === sec.name ? '' : p.category,
             run: () => this.choosePrompt(p.id)}))}));
       }},
      {id: 'persone', name: 'Persone', desc: 'Le istruzioni di base per l’IA', count: st.personas.length + 1,
       groups: q => {
         const current = UI.selectedPersona();
         const all = [{id: null, name: 'Predefinito', prompt: st.settings.system_prompt}, ...st.personas];
         const items = all.filter(p => Utils.looseMatch(q, p.name + ' ' + (p.prompt || ''))).map(p => ({
           title: p.name, sub: preview(p.prompt), tag: p.id === current ? 'in uso' : '',
           run: () => { this.finish(); UI.setPersona(p.id); }}));
         return items.length ? [{name: 'Persone', items}] : [];
       }},
      {id: 'modelli', name: 'Modelli', desc: 'Cambia il modello della chat', count: st.models.length,
       groups: q => {
         if (!st.models.length) {
           return q ? [] : [{name: 'Modelli', items: [{title: 'Nessun modello installato', sub: 'Scaricane uno da Modelli e memoria (Ctrl+K)',
                                                         run: () => { this.finish(); Models.open(); }}]}];
         }
         const current = UI.selectedModel();
         const items = st.models.filter(m => Utils.looseMatch(q, m)).map(m => ({
           title: m, sub: '', tag: m === current ? 'in uso' : '', run: () => { this.finish(); UI.setModel(m); }}));
         return items.length ? [{name: 'Modelli', items}] : [];
       }},
      {id: 'comandi', name: 'Comandi', desc: 'Le stesse azioni di Ctrl+K', count: Commands.all().filter(c => !c.noSlash).length,
       groups: q => {
         const items = Commands.all().filter(c => !c.noSlash && Utils.looseMatch(q, c.label)).map(c => ({
           title: c.label, sub: '', tag: c.shortcut || '', run: () => { this.finish(); setTimeout(() => c.action(), 60); }}));
         return items.length ? [{name: 'Comandi', items}] : [];
       }}
    ];
  },

  // Cosa mostrare per il testo della casella (q = quello che segue la barra): i gruppi di voci
  view(q) {
    const all = this.sections();
    if (this.section) {
      const sec = all.find(x => x.id === this.section);
      return {title: sec.name, groups: sec ? sec.groups(q) : []};
    }
    const named = Utils.sectionMatches(all, q);     // «/» da solo: tutte le sezioni; «/pro» → Prompt, «/pe» → Persone…
    if (named.length) {
      return {title: null, groups: [{name: 'Sezioni', items: named.map(sec => ({
        title: sec.name, sub: sec.desc, tag: String(sec.count), run: () => this.enter(sec.id)}))}]};
    }
    // altrimenti si cerca in tutte le sezioni insieme («/email», «/tema»)
    const groups = [];
    all.forEach(sec => {
      const items = sec.groups(q).flatMap(g => g.items);
      if (items.length) groups.push({name: sec.name, items: items.slice(0, sec.id === 'prompt' ? 50 : 6)});
    });
    return {title: null, groups};
  },

  // Chiamata a ogni modifica della casella
  update() {
    const v = $('#input').value, q = Utils.slashQuery(v, !!this.section);
    if (this.dismissed !== null && this.dismissed !== v) this.dismissed = null;
    if (q === null || this.dismissed !== null) { this.close(); return; }
    const view = this.view(q);
    this.flat = view.groups.flatMap(g => g.items);
    if (!this.flat.length && !this.section) { this.close(); return; }
    if (q !== this.lastQuery) this.index = 0;
    this.lastQuery = q;
    this.index = Math.min(this.index, Math.max(0, this.flat.length - 1));
    if (!this.el) {
      this.el = document.createElement('div');
      this.el.className = 'slash-menu';
      this.el.id = 'slashMenu';
      $('.input-inner').appendChild(this.el);
    }
    let i = 0;
    const back = this.section ? `<div class="slash-back" onmousedown="event.preventDefault();Slash.back()">‹ ${Utils.esc(view.title)}</div>` : '';
    const body = view.groups.map(g => `<div class="slash-group">${Utils.esc(g.name)}</div>` + g.items.map(it => {
      const n = i++;
      return `<div class="slash-item${n === this.index ? ' selected' : ''}" data-n="${n}" onmousedown="event.preventDefault();Slash.pick(${n})" onmouseenter="Slash.hover(${n})">` +
        `<span class="slash-title">${it.star ? `<span class="slash-star">${svg('star', 12)}</span>` : ''}${Utils.esc(it.title)}</span>` +
        `<span class="slash-cat">${Utils.esc(it.tag || '')}</span>` +
        (it.sub ? `<span class="slash-prev">${Utils.esc(it.sub)}</span>` : '') + '</div>';
    }).join('')).join('') || '<div class="slash-empty">Nessun risultato</div>';
    const hint = this.section ? '↑↓ scegli · Invio conferma · ⌫ indietro · Esc chiude' : '↑↓ scegli · Invio apre · Esc chiude';
    this.el.innerHTML = back + body + `<div class="slash-hint">${hint}</div>`;
    this.scrollToSelected();
  },

  close() {
    if (this.el) { this.el.remove(); this.el = null; }
    this.lastQuery = null; this.section = null;
  },

  // Apre una sezione: la casella torna a «/» e si può scrivere per cercare dentro la sezione
  enter(id) {
    const input = $('#input');
    this.section = id; this.lastQuery = null;
    input.value = '/'; UI.autoResize(); input.focus();
    this.dismissed = null;
    this.update();
  },

  // Torna all'elenco delle sezioni
  back() {
    if (!this.section) return;
    this.section = null; this.lastQuery = null;
    $('#input').value = '/'; UI.autoResize(); $('#input').focus();
    this.update();
  },

  // Chiude il menu e svuota la casella (per le voci che non inseriscono testo: persona, modello, comando)
  finish() {
    const input = $('#input');
    this.close(); this.dismissed = null;
    input.value = ''; UI.autoResize(); input.focus();
  },

  hover(n) {
    if (n === this.index || !this.el) return;
    this.index = n;
    this.el.querySelectorAll('.slash-item').forEach(el => el.classList.toggle('selected', Number(el.dataset.n) === n));
  },

  scrollToSelected() {
    const el = this.el && this.el.querySelector('.slash-item.selected');
    if (el) el.scrollIntoView({block: 'nearest'});
  },

  pick(n) {
    const it = this.flat[n];
    if (it) it.run();
  },

  // Tasti con il menu aperto. Restituisce true se il tasto è stato usato qui.
  key(e) {
    if (!this.el) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (this.flat.length) {
        this.index = (this.index + (e.key === 'ArrowDown' ? 1 : -1) + this.flat.length) % this.flat.length;
        this.el.querySelectorAll('.slash-item').forEach(el => el.classList.toggle('selected', Number(el.dataset.n) === this.index));
        this.scrollToSelected();
      }
      return true;
    }
    if ((e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.isComposing) || e.key === 'Tab') {
      e.preventDefault();
      this.pick(this.index);
      return true;
    }
    if (e.key === 'Backspace' && this.section && $('#input').value === '/') {   // dentro una sezione, con la sola barra
      e.preventDefault();
      this.back();
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      this.dismissed = $('#input').value; this.close();
      return true;
    }
    return false;
  },

  // Mette il testo del prompt nella casella (al posto di «/…») e registra l'uso
  async choosePrompt(id) {
    const p = App.state.prompts.items.find(x => x.id === id);
    if (!p) return;
    this.insert(p);
    try { App.state.prompts = await Net.post(`/api/prompts/${id}/use`); } catch (e) { /* la cronologia non è essenziale */ }
  },

  insert(p) {
    const input = $('#input');
    this.close(); this.dismissed = null;
    input.value = p.text;
    UI.autoResize();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    input.scrollTop = input.scrollHeight;
  },

  // Dalla palette comandi
  fromPalette() {
    const input = $('#input');
    input.focus();
    if (input.value.trim()) { Toast.show('Per aprire il menu «/» la casella deve essere vuota: poi digita «/».', 'info', 4000); return; }
    input.value = '/'; UI.autoResize(); this.dismissed = null; this.update();
  }
};

const Prompts = {
  editing: null,                      // id del prompt in modifica (null = nuovo)

  state() { return App.state.prompts; },

  open() {
    this.cancelEdit();
    const sel = $('#promptCategory');
    sel.innerHTML = this.state().categories.map(c => `<option value="${Utils.esc(c)}">${Utils.esc(c)}</option>`).join('');
    sel.value = 'Altro';
    const filter = $('#promptFilter');
    filter.innerHTML = '<option value="all">Tutti</option><option value="favorites">Preferiti</option><option value="recent">Usati di recente</option>' +
      this.state().categories.map(c => `<option value="${Utils.esc(c)}">${Utils.esc(c)}</option>`).join('');
    filter.value = 'all'; $('#promptSearch').value = '';
    $('#promptTitle').maxLength = this.state().max_title; $('#promptText').maxLength = this.state().max_text;
    this.render();
  },

  showRecent() { $('#promptFilter').value = 'recent'; this.render(); },

  render() {
    const p = this.state(), q = $('#promptSearch').value, mode = $('#promptFilter').value;
    const list = Utils.promptList(p.items, q, mode, p.categories);
    $('#promptList').innerHTML = list.length ? list.map(it => {
      const preview = it.text.replace(/\s+/g, ' ').trim();
      const used = it.uses ? `usato ${it.uses === 1 ? '1 volta' : it.uses + ' volte'}` : 'mai usato';
      return `<div class="mrow prompt-row">
        <button class="icon-btn star-btn${it.favorite ? ' on' : ''}" title="${it.favorite ? 'Preferito: clic per toglierlo' : 'Aggiungi ai preferiti'}" onclick="Prompts.toggleFavorite(${it.id})">${svg('star', 15)}</button>
        <div class="mrow-main">
          <div class="mrow-name">${Utils.esc(it.title)} <span class="pill">${Utils.esc(it.category)}</span></div>
          <div class="mrow-sub prompt-prev"><span>${Utils.esc(preview.length > 120 ? preview.slice(0, 120) + '…' : preview)}</span></div>
          <div class="mrow-sub"><span>${used}</span></div>
        </div>
        <button class="icon-btn" title="Inserisci nella casella di scrittura" onclick="Prompts.use(${it.id})">${svg('insert', 15)}</button>
        <button class="icon-btn" title="Modifica" onclick="Prompts.edit(${it.id})">${svg('edit', 15)}</button>
        <button class="icon-btn" title="Elimina" onclick="Prompts.remove(${it.id})">${svg('trash', 15)}</button>
      </div>`;
    }).join('') : `<div class="empty-note">${q || mode !== 'all' ? 'Nessun prompt corrisponde.' : 'Non hai ancora prompt: scrivine uno qui sotto.'}</div>`;
    this.updateCount();
  },

  updateCount() {
    const p = this.state(), len = $('#promptText').value.length;
    $('#promptCount').textContent = `${len} / ${p.max_text} caratteri`;
  },

  apply(r) { App.state.prompts = r; this.render(); },

  async save() {
    const body = {title: $('#promptTitle').value, text: $('#promptText').value, category: $('#promptCategory').value};
    const editing = this.editing;
    try {
      const r = editing === null ? await Net.post('/api/prompts', body) : await Net.put(`/api/prompts/${editing}`, body);
      this.cancelEdit(); this.apply(r);
    } catch (e) { Toast.show(e.message, 'error', 5000); return; }
    Toast.show(editing === null ? 'Prompt aggiunto' : 'Prompt salvato', 'success');
  },

  edit(id) {
    const it = this.state().items.find(x => x.id === id);
    if (!it) return;
    this.editing = id;
    $('#promptTitle').value = it.title; $('#promptText').value = it.text; $('#promptCategory').value = it.category;
    $('#promptFormLabel').textContent = 'Modifica prompt';
    $('#promptSave').textContent = 'Salva modifica';
    $('#promptCancel').style.display = '';
    this.updateCount();
    $('#promptTitle').focus();
  },

  cancelEdit() {
    this.editing = null;
    $('#promptTitle').value = ''; $('#promptText').value = ''; $('#promptCategory').value = 'Altro';
    $('#promptFormLabel').textContent = 'Nuovo prompt';
    $('#promptSave').textContent = 'Aggiungi prompt';
    $('#promptCancel').style.display = 'none';
    this.updateCount();
  },

  async toggleFavorite(id) {
    const it = this.state().items.find(x => x.id === id);
    if (!it) return;
    try { this.apply(await Net.put(`/api/prompts/${id}`, {favorite: !it.favorite})); }
    catch (e) { Toast.show(e.message, 'error'); }
  },

  async remove(id) {
    const it = this.state().items.find(x => x.id === id);
    if (!it) return;
    if (!await Dialog.confirm('Elimina prompt', `Eliminare «${it.title}»?`, 'Elimina', true)) return;
    try {
      const r = await Net.del(`/api/prompts/${id}`);
      if (this.editing === id) this.cancelEdit();
      this.apply(r);
    } catch (e) { Toast.show(e.message, 'error'); }
  },

  // «Inserisci»: chiude le impostazioni e mette il prompt nella casella (se c'è già del testo, lo aggiunge sotto)
  async use(id) {
    const it = this.state().items.find(x => x.id === id);
    if (!it) return;
    const input = $('#input'), had = input.value.trim();
    Modals.close('settingsModal');
    Slash.insert(had ? {text: input.value.replace(/\s+$/, '') + '\n\n' + it.text} : it);
    try { App.state.prompts = await Net.post(`/api/prompts/${id}/use`); } catch (e) { /* non essenziale */ }
  }
};

/* ============================================================
   SELEZIONE E COPIA
   Il testo selezionato non deve sparire quando la pagina ridisegna i messaggi; e il menu del
   tasto destro, con le voci nostre («Copia messaggio»), lo offriamo noi.
   ============================================================ */
