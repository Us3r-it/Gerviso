'use strict';
/* Gerviso — chats.js */
const App = {
  state: {
    settings: {}, models: [], modelsError: null, personas: [],
    chats: [],            // elenco per la barra laterale
    current: null,        // chat aperta: {id, title, model, persona_id, messages: [...]}
    context: null,        // stima del contesto usato dalla chat aperta
    streaming: false, streamId: null, generation: null, retainedTemps: new Set(), search: '', dataPath: '',
    ctxWarned: false, notice: null, info: '',
    chatView: 'all',      // 'all' = chat recenti, 'archive' = chat archiviate
    archivedCount: 0, selecting: false, selected: new Set(),
    prompts: {items: [], categories: [], max_title: 80, max_text: 4000}
  },
  get currentChat() { return this.state.current; },
  get currentId() { return this.state.current ? this.state.current.id : null; },

  async bootstrap() {
    const b = await Net.get('/api/bootstrap');
    const st = this.state;
    st.browsers=b.browsers||{};
    st.settings = b.config; st.models = b.models; st.modelsError = b.models_error;
    st.projects = b.projects || []; st.personas = b.personas; st.chats = b.conversations; st.dataPath = b.data_path; st.memory = b.memory; st.downloads = b.downloads;
    st.archivedCount = b.archived_count; st.prompts = b.prompts;
    UI.setTheme(st.settings.theme, false);
    UI.setFontSize(st.settings.font_size, false);
    UI.setFontFamily(st.settings.font_family || '', false);
    
    UI.applyLayout(); UI.updateKeyHints();
    UI.renderModelSelect(); UI.renderPersonaSelect();
    UI.renderChatList(); UI.renderMessages(); UI.updateTopbar(); UI.updateContext();
    if (b.models_error) { st.notice = {type: 'err', text: b.models_error.message}; UI.renderMessages(); }
    Models.refresh(true);
    this.startHeartbeat();
  },

  // Battito: dice al programma che la pagina è aperta. Senza battito (scheda chiusa) le chat temporanee
  // vengono scartate dal programma dopo qualche minuto.
  startHeartbeat() {
    if (this._beat) return;
    this._beat = setInterval(() => this.beat(), 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.beat(); });
  },

  async beat() {
    try { this.onPing(await Net.post('/api/ping',{pending:[...Attach.items,...[...Chats.drafts.values()].flatMap(d=>d.attached),...[...Chats.failedDrafts.values()].flat().flatMap(d=>d.attached)].map(i=>i.id).filter(Boolean),conversation_id:this.state.current?.temporary?this.state.current.id:null, retained_ids:[...this.state.retainedTemps]})); } catch (e) { /* se il programma non risponde lo dirà la prossima azione */ }
  },

  // Se la chat temporanea aperta non esiste più, il programma l'ha scartata: la pagina ricomincia da capo
  onPing(r) {
    const st = this.state, c = st.current;
    st.temporaryBytes=r.temporary_bytes;
    for(const id of st.retainedTemps)if(!r.temporary.includes(id)){st.retainedTemps.delete(id);Chats.forgetDrafts(id);}
    if (typeof Workspace!=='undefined') Workspace.renderSession();
    if (!c || !c.temporary || !c.id || st.streaming || r.temporary.includes(c.id)) return;
    Chats.leaveComposer(true);
    st.current = null; st.context = null; st.notice = null; st.tempMode = false;
    Chats.enterComposer(); WebUI.reset(); Artifacts.toggle(false); UI.renderModelSelect();
    UI.renderMessages(); UI.updateTopbar(); UI.updateContext(); UI.updateSendBtn(); Chats.refreshList();
    Toast.show('La chat temporanea è stata scartata: la pagina era rimasta inattiva per troppo tempo.', 'warn', 6000);
  },

  async refreshModels(showToast) {
    const ticket=this.catalogTicket=(this.catalogTicket||0)+1;
    let r;
    try { r=await Net.get('/api/models'); }
    catch {
      r={models:[],models_error:{message:'Elenco dei modelli non raggiungibile. Riprova tra poco.',kind:'catalog'}};
    }
    if(ticket!==this.catalogTicket)return;
    this.state.models = r.models; this.state.modelsError = r.models_error; Workspace.clearCapabilities();
    UI.renderModelSelect(true);
    if (r.models_error) { this.state.notice = {type: 'err', text: r.models_error.message}; UI.renderMessages(); }
    else {
      if (this.state.notice && this.state.notice.type === 'err') this.state.notice = null;
      UI.renderMessages();
      if (showToast) Toast.show(`${r.models.length} modelli disponibili`, 'success');
    }
  }
};

/* ============================================================
   CHAT
   ============================================================ */
const Chats = {
  navigation:0, failedDrafts:new Map(), drafts:new Map(),

  // Solo in memoria nella scheda. Mantieni la stessa lista per i caricamenti in corso.
  leaveComposer(discard=false) {
    const key=this.draftKey(), text=$('#input').value;
    if(discard || key==='temporary'){
      for(const item of Attach.items)Attach.release(item.id);
      this.forgetDrafts(key);
    }
    else if(text || Attach.items.length)this.drafts.set(key,{text,attached:Attach.items,project:Projects.current()?.id});
    $('#input').value='';
    Attach.clear();
  },
  enterComposer() {
    const key=this.draftKey(), saved=this.drafts.get(key);
    const draft=saved || this.failedDrafts.get(key)?.[0];
    if(draft && !draft.edit){
      if(saved)this.drafts.delete(key);
      else this.removeDraft(key,draft);
      $('#input').value=draft.text;
      Attach.restore(draft.attached);
    }
    UI.autoResize();
  },
  forgetDrafts(key) {
    for(const draft of [this.drafts.get(key),...(this.failedDrafts.get(key)||[])]){
      for(const item of draft?.attached||[])Attach.release(item.id);
    }
    this.drafts.delete(key);
    this.failedDrafts.delete(key);
  },

  draftKey() {
    return App.currentId ?? (App.state.tempMode ? 'temporary' : 'new:'+(Projects.draftId||0));
  },
  keepDraft(key,draft) {
    if(!this.failedDrafts.has(key)) this.failedDrafts.set(key,[]);
    this.failedDrafts.get(key).push(draft);
  },
  removeDraft(key,draft) {
    const queue=this.failedDrafts.get(key);
    if(!queue)return;
    const i=queue.indexOf(draft);
    if(i>=0)queue.splice(i,1);
    if(!queue.length)this.failedDrafts.delete(key);
  },
  updateDraftButton() {
    const button=$('#recoverDraft'), queue=this.failedDrafts.get(this.draftKey());
    button.hidden=App.state.streaming || !queue?.length;
    if(button.hidden)return;
    button.textContent=(queue[0].edit ? 'Recupera modifica' : 'Recupera bozza')+
      (queue.length>1 ? ' ('+queue.length+')' : '');
    button.title='Disponibile in questa scheda. Il testo già presente resta recuperabile.';
  },
  recoverDraft() {
    const key=this.draftKey(), draft=this.failedDrafts.get(key)?.[0];
    if(!draft || App.state.streaming || Attach.busy())return;
    if(Workspace.editor)return Toast.show('Concludi prima la modifica aperta.','warn');
    if(draft.edit && App.state.current?.messages.some(m=>m.id===draft.edit)){
      Workspace.beginEdit(draft.edit,draft.text);
      if(!Workspace.editor)return;
    }else{
      const input=$('#input');
      if(input.value || Attach.items.length)this.keepDraft(key,{text:input.value,attached:Attach.snapshot()});
      input.value=draft.text;
      Attach.restore(draft.attached);
      UI.autoResize();
      input.focus();
    }
    this.removeDraft(key,draft);
    this.updateDraftButton();
  },
  activeView(){return App.state.generation?.chat===App.state.current;},
  generationInfo(text){const g=App.state.generation;if(!g)return;g.info=text;if(this.activeView())UI.setInfo(text);},
  fromServer(conv, messages) {
    return {
      id: conv.id, title: conv.title, model: conv.model, persona_id: conv.persona_id, project_id: conv.project_id ?? null,
      web:conv.web||{}, pinned: !!conv.pinned, archived: !!conv.archived, temporary: !!conv.temporary,
      messages: messages.map(m => ({id: m.id, role: m.role === 'assistant' ? 'ai' : 'user',
                                    content: m.content, joinedCode:m.joined_code, revisions:m.revisions, ts: (m.created_at || 0) * 1000, important: !!m.important, prompt_tokens: m.prompt_tokens,
                                    attachments: m.attachments || [], rag:m.rag||null, web:m.web||null,
                                    // dati della risposta (assenti nei messaggi vecchi)
                                    model: m.model || null, tok_s: m.tok_s, eval_tokens: m.eval_tokens,
                                    total_ms: m.total_ms, load_ms: m.load_ms, finish: m.finish || null,
                                    rating: m.rating || 0, truncated: m.truncated || null}))
    };
  },

  async refreshList() {
    const st = App.state;
    try {
      const archive = st.chatView === 'archive';
      const r = await Net.get(`/api/conversations?q=${encodeURIComponent(st.search)}&archived=${archive ? 1 : 0}${Projects.filterId ? `&project_id=${Projects.filterId}` : ""}`);
      st.chats = r.conversations; st.archivedCount = r.archived_count; if(Array.isArray(r.projects))st.projects=r.projects;
      if (archive && !r.archived_count) { st.chatView = 'all'; return this.refreshList(); }   // l'archivio si è svuotato
      const ids = new Set(st.chats.map(c => c.id));
      st.selected = new Set([...st.selected].filter(id => ids.has(id)));
      UI.renderChatList();
    } catch (e) { Toast.show(e.message, 'error'); }
  },

  // ---- fissate, archivio, selezione multipla ----
  flags(id) {
    const st = App.state;
    return st.chats.find(c => c.id === id) || (st.current && st.current.id === id ? st.current : null);
  },

  async setFlags(id, body, message) {
    const st = App.state;
    try {
      const r = await Net.patch(`/api/conversations/${id}`, body);
      if (st.current && st.current.id === id) { st.current.pinned = !!r.conversation.pinned; st.current.archived = !!r.conversation.archived; }
    } catch (e) { Toast.show(e.message, 'error'); return; }
    await this.refreshList();
    Toast.show(message, 'success');
  },

  pin(id) {
    const c = this.flags(id);
    if (c) this.setFlags(id, {pinned: !c.pinned}, c.pinned ? 'Chat non più fissata' : 'Chat fissata in alto');
  },

  archive(id) {
    const c = this.flags(id);
    if (c) this.setFlags(id, {archived: !c.archived}, c.archived ? 'Chat ripristinata' : 'Chat archiviata');
  },

  async toggleArchiveView() {
    const st = App.state;
    st.chatView = st.chatView === 'archive' ? 'all' : 'archive';
    st.selecting = false; st.selected = new Set();
    UI.showSidebar();
    await this.refreshList();
    if (st.chatView === 'archive' && !st.chats.length) Toast.show('Non ci sono chat archiviate.', 'info');
  },

  startSelect(firstId) {
    const st = App.state;
    st.selecting = true; st.selected = new Set(firstId ? [firstId] : []);
    UI.showSidebar(); UI.renderChatList();
  },

  endSelect() {
    const st = App.state;
    if (!st.selecting) return;
    st.selecting = false; st.selected = new Set(); UI.renderChatList();
  },

  onItemClick(id) { if (App.state.selecting) this.toggleSelect(id); else this.load(id); },

  toggleSelect(id) {
    const sel = App.state.selected;
    if (sel.has(id)) sel.delete(id); else sel.add(id);
    UI.renderChatList();
  },

  selectAll() {
    const st = App.state;
    st.selected = st.selected.size === st.chats.length ? new Set() : new Set(st.chats.map(c => c.id));
    UI.renderChatList();
  },

  // Elimina, archivia o ripristina tutte le chat selezionate
  async bulk(action) {
    const st = App.state, ids = [...st.selected];
    if (!ids.length) { Toast.show('Seleziona almeno una chat.', 'warn'); return; }
    if (action === 'archive' && st.chatView === 'archive') action = 'unarchive';
    if (action === 'delete') {
      if (st.streaming) { Toast.show('Premi prima Stop', 'warn'); return; }
      const what = ids.length === 1 ? 'la chat selezionata' : `${ids.length} chat`;
      if (!await Dialog.confirm('Elimina chat', `Eliminare ${what}? L’operazione non si può annullare.`, 'Elimina', true)) return;
    }
    let r;
    try { r = await Net.post('/api/conversations/bulk', {ids, action}); }
    catch (e) { Toast.show(e.message, 'error'); return; }
    if(action==='delete')for(const id of ids)this.forgetDrafts(id);
    if (action === 'delete' && ids.includes(App.currentId)) {
      this.leaveComposer(true);
      st.current = null; st.context = null; st.notice = null; st.tempMode = false;
      this.enterComposer(); WebUI.reset(); Artifacts.toggle(false); UI.renderModelSelect(); UI.renderMessages(); UI.updateTopbar(); UI.updateContext();
    }
    if (action !== 'delete' && st.current && ids.includes(st.current.id)) st.current.archived = action === 'archive';
    st.selecting = false; st.selected = new Set();
    await this.refreshList();
    const n = r.count, one = n === 1;
    Toast.show({delete: one ? '1 chat eliminata' : `${n} chat eliminate`,
                archive: one ? '1 chat archiviata' : `${n} chat archiviate`,
                unarchive: one ? '1 chat ripristinata' : `${n} chat ripristinate`}[action], 'success');
  },

  async new(projectId = null, temporary = false) {
    const st = App.state;
    if (st.streaming && (!st.streamId||st.generation?.finishing)) { Toast.show('Attendi l’avvio della risposta.', 'warn'); return false; }
    if(typeof Artifacts!=='undefined'&&!await Artifacts.guard())return false;
    if (!(await this.discardCurrentTemporary())) return false;
    this.navigation++;
    const refresh=st.chatView!=='all'||Projects.filterId!==null;
    if(st.chatView!=='all')st.chatView='all';
    this.leaveComposer();
    WebUI.reset(); Artifacts.toggle(false); UI.resetGreeting(); st.current = null; st.context = null; st.lastContext=null; st.ctxWarned = false; st.notice = null; st.tempMode = temporary; Projects.draftId = projectId; Projects.filterId = null; if(projectId) Projects.expanded.add(projectId);
    this.enterComposer();
    if(refresh) await this.refreshList();
    if (st.modelsError) st.notice = {type: 'err', text: st.modelsError.message};
    UI.renderModelSelect(); UI.renderPersonaSelect();
    UI.renderMessages(); UI.renderChatList(); UI.updateTopbar(); UI.updateContext();
    UI.setInfo(this.activeView()?st.generation.info:''); UI.updateSendBtn(); UI.updateGenerationClock();
    if (window.innerWidth <= 900 && $('#sidebar').classList.contains('open')) UI.toggleSidebar();
    const previousFocus=document.activeElement;
    setTimeout(() => {if(document.activeElement===previousFocus && !Modals.top) $('#input').focus();}, 100);
    return true;
  },

  async newTemp() {
    const st = App.state;
    if (st.streaming && (!st.streamId||st.generation?.finishing)) { Toast.show('Attendi l’avvio della risposta.', 'warn'); return; }
    if (!(await this.new(null,true))) return;
    Toast.show('Chat temporanea: sparisce quando ne apri un’altra o dopo qualche minuto dalla chiusura della pagina. Salvala col pulsante in alto.', 'info', 3000);
  },

  async saveTemporary() {
    const st = App.state, c = st.current;
    if (!c || !c.temporary) return;
    await this.untemp(c.id);
  },

  // Rende permanente una chat temporanea (dal menu della barra laterale o dal pulsante in alto)
  async untemp(id) {
    let saved;
    try { saved=await Net.patch(`/api/conversations/${id}`, {temporary: false}); } catch (e) { Toast.show(e.message, 'error'); return; }
    const st = App.state;
    st.retainedTemps.delete(id);
    if (st.current && st.current.id === id) { st.current.temporary = false; st.tempMode = false; st.context=saved.context; st.lastContext=null; UI.updateTopbar(); UI.updateContext(); await Notes.refreshContext(); }
    await this.refreshList();
    Toast.show('Chat salvata: resta nell’elenco anche quando la chiudi.', 'success');
  },

  // Scarta la chat temporanea aperta. Chiede conferma se ci sono messaggi.
  // Restituisce true se la chat non c'era più (o è stata scartata), false se la persona ha annullato.
  async discardCurrentTemporary() {
    const st = App.state, c = st.current;
    if (!c || !c.temporary || !c.id) return true;
    if(st.streaming){st.retainedTemps.add(c.id);return true;}
    st.retainedTemps.delete(c.id);
    if (c.messages && c.messages.length &&
        !await Dialog.confirm('Scartare la chat temporanea?',
                              `«${c.title}» è una chat temporanea: se la scarti ora, la perdi.`, 'Scarta', true)) return false;
    st.tempMode = false;
    try { await Net.del(`/api/conversations/${c.id}`); } catch (e) { Toast.show(e.message,'error');st.tempMode=true;return false; }
    this.leaveComposer(true);
    st.current = null; st.context = null; st.notice = null;
    this.enterComposer(); UI.renderMessages(); UI.updateTopbar(); UI.updateContext();
    await this.refreshList();
    return true;
  },

  async load(id) {
    const st = App.state;
    if (st.streaming && (!st.streamId||st.generation?.finishing)) { Toast.show('Attendi l’avvio della risposta.', 'warn'); return; }
    const ticket=++this.navigation, before=st.generation;
    if(id!==App.currentId&&typeof Artifacts!=='undefined'&&!await Artifacts.guard())return;
    if (st.current && st.current.temporary && st.current.id && st.current.id !== id) {
      if (!(await this.discardCurrentTemporary())) return;
    }
    try {
      let d = await Net.get(`/api/conversations/${id}`);
      if(ticket!==this.navigation)return;
      if(before?.chat.id===id && before.finishing){
        // A buffered GET can precede the final database commit. Use the final snapshot if available.
        if(before.final)d=before.final;
        else if(st.generation!==before)d=await Net.get(`/api/conversations/${id}`);
      }
      if(ticket!==this.navigation)return;
      const g=st.generation, switching=id!==App.currentId;
      if (switching) { this.leaveComposer(); WebUI.reset(); Artifacts.toggle(false); }
      st.current = g?.chat.id===id&&!g.final?g.chat:this.fromServer(d.conversation, d.messages); st.tempMode = st.current.temporary; Projects.draftId=null; if(st.current.project_id) Projects.expanded.add(st.current.project_id);
      if(switching)this.enterComposer();
      st.context = g?.chat===st.current?(g.context||d.context):d.context; st.lastContext=null; st.ctxWarned = false; st.notice = g?.chat===st.current?g.notice:null;
    } catch (e) { Toast.show(e.message, 'error'); this.refreshList(); return; }
    UI.renderModelSelect(); UI.renderPersonaSelect();
    UI.renderMessages(); UI.renderChatList(); UI.updateTopbar(); UI.updateContext();
    UI.setInfo(this.activeView()?st.generation.info:''); UI.updateSendBtn(); UI.updateGenerationClock();
    if (window.innerWidth <= 900 && $('#sidebar').classList.contains('open')) UI.toggleSidebar();
  },

  async reloadCurrent() {
    const chat = App.state.current;
    if (!chat || !chat.id) return;
    try {
      const d = await Net.get(`/api/conversations/${chat.id}?model=${encodeURIComponent(UI.selectedModel())}`);
      App.state.current = this.fromServer(d.conversation, d.messages);
      App.state.context = d.context;
    } catch (e) { /* resta quello che c'è */ }
  },

  async delete(id) {
    const st = App.state;
    if (st.streaming) { Toast.show('Premi prima Stop', 'warn'); return; }
    const chat = st.chats.find(c => c.id === id);
    if (!await Dialog.confirm('Elimina chat', `Eliminare «${chat ? chat.title : 'questa chat'}»? L’operazione non si può annullare.`, 'Elimina', true)) return;
    try { await Net.del(`/api/conversations/${id}`); } catch (e) { Toast.show(e.message, 'error'); return; }
    if (App.currentId === id) { this.leaveComposer(true); st.current = null; st.context = null; st.notice = null; st.tempMode = false;
      this.enterComposer(); WebUI.reset(); Artifacts.toggle(false); UI.renderModelSelect(); UI.renderMessages(); UI.updateTopbar(); UI.updateContext(); }
    st.retainedTemps.delete(id);this.forgetDrafts(id);
    await this.refreshList();
    Toast.show('Chat eliminata', 'success');
  },

  async rename(id) {
    const chat = App.state.chats.find(c => c.id === id);
    if (!chat) return;
    const title = await Dialog.prompt('Rinomina chat', chat.title);
    if (!title || !title.trim()) return;
    try {
      const r = await Net.patch(`/api/conversations/${id}`, {title});
      if (App.currentId === id) App.state.current.title = r.conversation.title;
    } catch (e) { Toast.show(e.message, 'error'); return; }
    await this.refreshList(); UI.updateTopbar();
    Toast.show('Chat rinominata', 'success');
  },

  async duplicate(id) {
    try { await Net.post(`/api/conversations/${id}/duplicate`); } catch (e) { Toast.show(e.message, 'error'); return; }
    await this.refreshList();
    Toast.show('Chat duplicata', 'success');
  },

  async export(id, format) {
    try {
      const f = await Net.get(`/api/conversations/${id}/export?format=${format}`);
      if (await Utils.saveFile(f.filename, f.content, f.mime)) Toast.show('Download della chat avviato', 'info');
    } catch (e) { Toast.show(e.message, 'error'); }
  },

  async clearCurrent() {
    const st = App.state, chat = st.current;
    if (!chat || !chat.id || st.streaming || !chat.messages.length) return;
    if (!await Dialog.confirm('Svuota chat', 'Eliminare tutti i messaggi di questa chat?', 'Svuota', true)) return;
    try {
      const r = await Net.post(`/api/conversations/${chat.id}/truncate`, {from_message_id: chat.messages[0].id});
      chat.messages = []; st.context = r.context;
    } catch (e) { Toast.show(e.message, 'error'); return; }
    UI.renderMessages(); UI.updateContext();
  },

  // Il pulsante in basso a destra è anche «Stop»; il tasto Invio invece non ferma mai la risposta
  onSendClick() {
    if (App.state.streaming) this.stop(); else this.send();
  },

  // Il testo di una conversazione, da incollare dove si vuole (solo testo: niente allegati)
  plainText(title, messages) {
    return `${title}\n\n` + messages.map(m => `${m.role === 'user' ? 'Tu' : 'AI'}:\n${m.content}`).join('\n\n');
  },

  async copyText(id) {
    const st = App.state;
    try {
      let title, msgs;
      if (id && st.current && st.current.id === id) {
        title = st.current.title; msgs = st.current.messages.filter(m => !m.streaming);
      } else if (id) {
        const d = await Net.get(`/api/conversations/${id}`);
        title = d.conversation.title;
        msgs = d.messages.map(m => ({id:m.id,role: m.role === 'assistant' ? 'ai' : 'user', content: m.content}));
      } else { Toast.show('Apri prima una chat.', 'warn'); return; }
      msgs = msgs.filter(m => m.content);
      if (!msgs.length) { Toast.show('La chat è vuota: non c’è niente da copiare.', 'warn'); return; }
      const full=await Promise.all(msgs.map(async m=>m.role!=='user'&&m.content.includes('[Artefatto separato]')?{...m,content:(await Net.get(`/api/messages/${m.id}/source`)).content}:m));
      await Utils.copy(this.plainText(title, full));
      Toast.show('Conversazione copiata', 'success');
    } catch (e) { Toast.show(e.message, 'error'); }
  },

  async send(text) {
    const st = App.state, input = $('#input');
    const t = (text === undefined ? input.value : text).trim();
    const files = Attach.payload(), draftText=input.value, navigation=this.navigation;
    if ((!t && !files.length) || st.streaming) return;
    if (Attach.busy()) { Toast.show('Aspetta che il documento sia stato letto.', 'warn'); return; }
    const model = UI.selectedModel();
    if (!model || !st.models.includes(model)) { Toast.show('Seleziona un modello disponibile.', 'error', 6000); return; }
    const origin=st.current, approved=await Workspace.approveProvider(model);
    if(!approved||st.current!==origin||st.streaming||UI.selectedModel()!==model)return;
    const payload={conversation_id: App.currentId, text:t, model, provider_confirm:approved, persona_id:UI.selectedPersona(), attachments:files, temporary:App.state.tempMode, ...(!App.currentId&&Projects.draftId?{project_id:Projects.draftId}:{})};
    try{if(!await WebUI.prepare(payload))return;}catch(e){Toast.show(e.message,'error');return;}
    if(navigation!==this.navigation || origin!==st.current || st.streaming || UI.selectedModel()!==model || !st.models.includes(model))return;
    if(input.value!==draftText || Attach.busy() || JSON.stringify(files)!==JSON.stringify(Attach.payload())){
      Toast.show('Bozza cambiata durante la conferma. Controllala e invia di nuovo.','warn');
      return;
    }
    const snapshot = Attach.snapshot();
    input.value = ''; UI.autoResize(); Attach.clear();
    await this.run(payload,t,snapshot);
  },

  // Manda una richiesta già pronta (le «Azioni» sotto la risposta). Non tocca ciò che stai scrivendo né gli allegati.
  async sendAction(prompt) {
    const st = App.state;
    if (!st.current || !st.current.id || st.streaming) return;
    const model = UI.selectedModel();
    if (!model || !st.models.includes(model)) { Toast.show('Seleziona un modello disponibile.', 'error', 6000); return; }
    const origin=st.current, approved=await Workspace.approveProvider(model);
    if(!approved||st.current!==origin||st.streaming||UI.selectedModel()!==model)return;
    await this.run({conversation_id: App.currentId, text: prompt, model, provider_confirm:approved, persona_id: UI.selectedPersona(),
                    attachments: [], temporary: App.state.tempMode}, prompt, []);
  },

  async regenerate() {
    const st = App.state, chat = st.current;
    if (!chat || !chat.id || st.streaming || !chat.messages.length) return;
    if(typeof Artifacts!=='undefined'&&!await Artifacts.guard())return;
    const model=UI.selectedModel();if(!model)return Toast.show('Seleziona un modello.','warn');const approved=await Workspace.approveProvider(model);if(!approved||st.current!==chat||st.streaming||UI.selectedModel()!==model)return;
    const payload={conversation_id:chat.id,regenerate:true,model,provider_confirm:approved,persona_id:UI.selectedPersona()};
    try{if(!await WebUI.prepare(payload))return;}catch(e){Toast.show(e.message,'error');return;}
    if(chat.messages.length)await this.run(payload,null);
  },

  editMessage(id) { Workspace.beginEdit(id); },

  async submitEdit(chat, msg, text, form) {
    const st = App.state;
    if (st.streaming || st.current !== chat || msg.role !== 'user' || !UI.selectedModel()) return;
    if(typeof Artifacts!=='undefined'&&!await Artifacts.guard())return;
    const model=UI.selectedModel();if(!model)return Toast.show('Seleziona un modello.','warn');const approved=await Workspace.approveProvider(model);if(!approved||st.current!==chat||st.streaming||UI.selectedModel()!==model)return;
    const payload={conversation_id:chat.id,regenerate:true,edit_message_id:msg.id,text,model,provider_confirm:approved,persona_id:UI.selectedPersona()};
    try{if(!await WebUI.prepare(payload))return;}catch(e){Toast.show(e.message,'error');return;}
    if(st.current!==chat || st.streaming)return;
    if(form){
      if(Workspace.editor?.form!==form || form.querySelector('textarea').value.trim()!==text)return;
      Workspace.cancelEdit();
    }
    await this.run(payload,null);
  },

  async copyMessage(btn) {
    const chat = App.state.current;
    const el = btn.closest('.message');
    const msg = chat && chat.messages.find(m => String(m.id) === el.dataset.id);
    if(msg)try{const content=msg.role!=='user'&&msg.content.includes('[Artefatto separato]')?(await Net.get(`/api/messages/${msg.id}/source`)).content:msg.content;await Utils.copy(content);Toast.show('Copiato','success');}catch(e){Toast.show(e.message,'error');}
  },

  // Toglie dal contesto (o rimette) un allegato già inviato: nella chat resta, ma l'IA non lo vede più
  async toggleAttachment(aid) {
    const st = App.state, chat = st.current;
    if (!chat) return;
    if (st.streaming) { Toast.show('Aspetta la fine della risposta.', 'warn'); return; }
    let att = null, msg = null;
    for (const m of chat.messages) { const a = (m.attachments || []).find(x => x.id === aid); if (a) { att = a; msg = m; break; } }
    if (!att) return;
    try {
      const r = await Net.patch(`/api/attachments/${aid}`, {excluded: !att.excluded});
      att.excluded = r.excluded; st.context = r.context; st.lastContext=null; Workspace.summaryView=null;
    } catch (e) { Toast.show(e.message, 'error'); return; }
    UI.rerenderMessage(msg); UI.updateContext();
    if(st.context?.model!==UI.selectedModel())await Notes.refreshContext();
    Toast.show(att.excluded ? 'Allegato fuori dal contesto: l’IA non lo vedrà più.' : 'Allegato di nuovo nel contesto.', 'info');
  },

  // «Continua» sotto una risposta tagliata
  continueReply() {
    return this.sendAction('Continua da dove ti sei interrotto, senza ripetere ciò che hai già scritto.');
  },

  async stop() {
    const st = App.state;
    if (!st.streaming || !st.streamId) return;
    this.generationInfo('Interruzione…');
    try { await Net.post('/api/chat/stop', {stream_id: st.streamId}); } catch (e) { /* la risposta finirà comunque */ }
  },

  // Invia la richiesta e mostra la risposta mentre arriva
  async run(payload, userText, attached = []) {
    const st = App.state;
    if (st.streaming) return;
    if(!payload.web){try{if(!await WebUI.prepare(payload))return;}catch(e){Toast.show(e.message,'error');return;}}
    payload.artifact_mode=Artifacts.enabled?'force':'off';
    if(!payload.regenerate && payload.artifact_mode!=='off' && Artifacts.target?.chat===App.currentId){payload.artifact_target={mid:Artifacts.target.mid,block:Artifacts.target.block,revision:Artifacts.target.revision};Artifacts.clearTarget();}
    st.notice = null; Workspace.summaryView=null;
    if (st.chatView !== 'all' && !payload.conversation_id) st.chatView = 'all';
    let chat = st.current;
    if (!chat) {
      chat = {id: null, web:payload.web, title: 'Nuova chat', model: payload.model, persona_id: payload.persona_id, temporary: !!payload.temporary, project_id:payload.project_id||null, messages: []};
      st.current = chat;
      WebUI.reset();
    }
    // Keep an untouched fallback if even the post-stream reload fails.
    const original = payload.regenerate ? {...chat} : null;
    if (original) {
      const index = payload.edit_message_id == null ? -1 :
        chat.messages.findIndex(m => m.id === payload.edit_message_id);
      if (index >= 0) {
        chat.messages = chat.messages.slice(0,index+1);
        chat.messages[index] = {...chat.messages[index],content:payload.text};
      } else {
        chat.messages = chat.messages.slice(0,chat.messages.at(-1)?.role==='ai' ? -1 : undefined);
      }
    }
    const navigation = this.navigation;
    const newKey=chat.temporary?'temporary':'new:'+(chat.project_id||0);
    let queued=null, draftKey=null;
    let restoredInput = false, committedId = null;
    const now = Date.now();
    const user = payload.regenerate ? null : {
      id: 'tmp-u', role: 'user', content: userText || 'Riassumi il documento allegato…', ts: now,
      attachments: attached.map(a => ({name: a.name, pages: a.last - a.first + 1,
                                       chars: Math.round(Attach.tokens(a) * 3.3), ...(a.kind==='image'?{image_mime:a.image_mime,image_width:a.image_width,image_height:a.image_height,preview:a.preview}:{})}))};
    const ai = {id: 'tmp-a', role: 'ai', content: '', thinking: '', streaming: true, ts: now};
    if (user) chat.messages.push(user);
    chat.messages.push(ai);
    st.streaming = true; st.streamId = null;
    const g=st.generation={chat,started:performance.now(),info:'Elaborazione…',context:null,notice:null};
    const visible=()=>st.current===chat;
    const timer=setInterval(()=>UI.updateGenerationClock(),250);UI.updateGenerationClock();
    UI.renderMessages(); UI.updateTopbar(); UI.updateSendBtn();
    UI.setInfo('Elaborazione… la lettura iniziale può richiedere tempo');
    const paint = Utils.throttle(() => {if(visible()&&st.generation===g)UI.updateStreamingMessage(ai);}, 40);

    let failure = null, info = '', artifactUpdated=null;
    try {
      await Net.stream('/api/chat', payload, ev => {
        if(ev.type==='web_start'){st.streamId=ev.stream_id;this.generationInfo('Valuto la richiesta…');}
        else if(ev.type==='web_progress'){this.generationInfo(ev.stage+(ev.total?' · '+ev.completed+'/'+ev.total:''));}
        else if (ev.type === 'start') {
          st.streamId = ev.stream_id; chat.id = ev.conversation_id; chat.title = ev.title;
          chat.model = ev.model; g.context=ev.context; if(visible()){Projects.draftId=null; st.context = ev.context; st.lastContext={chatId:chat.id,plan:ev.context};}
          if (user && ev.text && ev.text !== user.content) { user.content = ev.text; if(visible())UI.renderMessages(); }
          if (ev.context.smart && (ev.context.omitted_messages || ev.context.partial_documents || ev.context.documents_used < ev.context.documents_total)) {
            g.notice={type:'warn',text:`Contesto ottimizzato: ${ev.context.omitted_messages} messaggi non inclusi; ${ev.context.partial_documents} allegati parziali, ${ev.context.documents_total-ev.context.documents_used} esclusi. Controlla la sidebar Sessione.`}; if(visible()){st.notice=g.notice;UI.renderMessages();}
          } else if (ev.context.level === 'high' && !st.ctxWarned) {
            st.ctxWarned = true;
            const used = `~${Utils.fmt(ev.context.used)} token su ${Utils.fmt(ev.context.limit)}`;
            g.notice = {type: 'warn', text: ev.context.over
              ? `Il documento e la conversazione superano il contesto (${used}). Ollama taglierà le parti più vecchie, quindi il modello potrebbe non vedere l’inizio del documento. Scegli meno pagine, alza il contesto nelle Impostazioni oppure apri una nuova chat.`
              : `La conversazione sta riempiendo il contesto (${used}). Il modello potrebbe ignorare le parti più vecchie. Conviene aprire una nuova chat, oppure aumentare il contesto nelle Impostazioni.`};
            if(visible()){st.notice=g.notice;UI.renderMessages();}
          }
          if(ev.web_partial){g.notice={type:'warn',text:'Ricerca parziale: alcune pagine non sono leggibili. Consulta il pannello delle fonti.'};if(visible()){st.notice=g.notice;UI.renderMessages();}}
          if(visible()){UI.updateTopbar(); UI.updateContext();} Chats.refreshList();
        } else if (ev.type === 'thinking') {
          ai.thinking += ev.t; this.generationInfo('Ragionamento…'); paint();
        } else if (ev.type === 'text') {
          if (!ai.content) this.generationInfo('Scrittura…');
          ai.content += ev.t; paint();
        } else if (ev.type === 'replace') {
          if(visible())document.querySelectorAll('.msg-body.streaming .file-card').forEach(el=>el.remove());
          ai.content=ev.t; this.generationInfo('Scrittura…');paint();
        } else if(ev.type==='artifact_progress'){
          this.generationInfo('Completamento artefatto · tentativo '+ev.attempt);
        } else if(ev.type==='artifact_updated'){
          artifactUpdated=ev;
        } else if (ev.type === 'done') {
          committedId = ev.message_id;
          const tps = ev.stats && ev.stats.tok_s;
          info = ev.stopped ? 'Interrotto' : (tps ? `${chat.model} · ${tps.toLocaleString('it-IT', {maximumFractionDigits: 1})} token/s` : '');
        } else if (ev.type === 'error') {
          failure = ev;
        }
      });
      if (!info && !failure) info = '';
    } catch (err) {
      failure = {message: err.message || 'Errore di rete.', kind: err.kind || 'connection'};
      if(!st.streamId && user){ failure.restore_text=userText||''; if(!chat.id) failure.conversation_deleted=true; }
    }

    g.finishing=true;st.streamId = null;clearInterval(timer);UI.updateGenerationClock();
    try {
      let restored=null;
      if(!failure?.conversation_deleted && chat.id){
        try{const d=await Net.get(`/api/conversations/${chat.id}?model=${encodeURIComponent(chat.model||payload.model)}`);g.final=d;restored=this.fromServer(d.conversation,d.messages);g.context=d.context;const last=restored.messages.at(-1);if(ai.thinking&&last?.role==='ai'&&last.id===committedId)Object.assign(last,{thinking:ai.thinking,thinkingOpen:ai.thinkingOpen});}catch(e){ai.streaming=false;if(!failure)failure={message:e.message};}
      }
      if(failure){
        g.notice={type:'err',text:failure.message};info='Errore';
        draftKey=failure.conversation_deleted ? newKey : chat.id??newKey;
        if(payload.edit_message_id!=null){
          queued={edit:payload.edit_message_id,text:payload.text,attached:[]};
        }else if(failure.restore_text!=null){
          if(visible()&&!$('#input').value&&!Attach.items.length){$('#input').value=failure.restore_text;UI.autoResize();Attach.restore(attached);restoredInput=true;}
          else queued={text:failure.restore_text,attached};
        }
        if(queued)this.keepDraft(draftKey,queued);
        if(!visible())Toast.show(`Errore in «${chat.title}»: ${failure.message}`,'error');
      }
      if(!failure && !payload.conversation_id && chat.id && this.failedDrafts.has(newKey)){
        for(const draft of this.failedDrafts.get(newKey))this.keepDraft(chat.id,draft);
        this.failedDrafts.delete(newKey);
      }
      if(visible()){
        if(failure?.conversation_deleted){
          st.current=null;st.context=null;
          if(chat.project_id)Projects.draftId=chat.project_id;
          // A failed first send has no persisted preferences. Restore filters only,
          // without switching on Web or granting any new consent.
          if(navigation===this.navigation)WebUI.draft={...payload.web,enabled:false};
        }
        else if(restored){
          if(Artifacts.state?.mid===ai.id && Artifacts.state.chat===chat.id && committedId)
            Artifacts.state.mid=committedId;
          st.current=restored;st.context=g.context;
        }
        else if(original)st.current=original;
        else ai.streaming=false;
        st.notice=g.notice;
        UI.setInfo(info);
        const confirmed = !failure && restored && committedId && restored.messages.at(-1)?.id === committedId;
        UI.renderMessages(confirmed ? g : null);
        UI.updateTopbar();
        UI.updateContext();
      }
      if(artifactUpdated && Artifacts.state?.mid===artifactUpdated.mid && Artifacts.state?.block===artifactUpdated.block){try{await Artifacts.refresh();}catch(e){Toast.show(e.message,'warn');}}
      Models.refresh(true);
      if(!failure&&st.settings.memory_suggestions&&st.settings.memory_enabled&&!chat.temporary){try{if(chat.project_id){const m=await Net.get(`/api/memory?project_id=${chat.project_id}`);if(m.proposals?.length)Toast.show("Proposte di memoria disponibili nel progetto.","info");}else{const old=st.memory?.proposals?.length||0;st.memory=await Net.get("/api/memory");if((st.memory.proposals?.length||0)>old)Toast.show("Nuova proposta di memoria: Impostazioni → Memoria.","success");}}catch(e){}}
    } finally {
      clearInterval(timer);st.generation=null;st.streaming=false;
      UI.updateGenerationClock();UI.updateSendBtn();await this.refreshList();
    }
    const sameView=()=>navigation===this.navigation && !st.streaming &&
      App.currentId===(failure?.conversation_deleted ? null : chat.id);
    if(failure?.kind==='web' && sameView()){
      const yes=await Dialog.confirm('Ricerca web non riuscita',failure.message+'\nContinuare senza web per questa richiesta? Puoi anche cambiare motore e riprovare.','Continua senza web');
      if(!sameView())return;
      if(yes){
        const retry={...payload,web_skip:true};
        if(failure.conversation_deleted){
          retry.conversation_id=null;
          retry.web={...payload.web,enabled:false};
        }
        // Only consume the exact failed draft we put back, never a later draft.
        if(restoredInput && $('#input').value===failure.restore_text &&
           !Attach.busy() && JSON.stringify(Attach.payload())===JSON.stringify(payload.attachments||[])){
          $('#input').value='';Attach.clear();UI.autoResize();
        }
        if(queued)this.removeDraft(draftKey,queued);
        await this.run(retry,userText,attached);
      }else if(await Dialog.confirm('Verifica motore','Vuoi aprire i motori di ricerca per controllare indirizzo, provare la connessione o scegliere Wikipedia (solo enciclopedia, senza chiave)?','Configura motori')){
        if(sameView())await WebUI.settings(true);
      }
    }
    if (App.currentId===chat.id&&!Sel.any($('#chatContainer')) && !document.activeElement.closest('.thinking,#artifactPanel')) $('#input').focus();     // il cursore nella casella toglierebbe la selezione
  }
};

/* ============================================================
   ALLEGATI (PDF e file di testo)
   ============================================================ */
