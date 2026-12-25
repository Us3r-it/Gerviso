/* Gerviso — presentazione della sessione e preferenze dell'interfaccia.
   Nessuna duplicazione dello stato delle chat e nessun dato dimostrativo. */
const Workspace = {
  right: false, rightTab: "session", managementOverride: false, context: null, caps: new Map(), cloudModels: new Set(), mapOpen: false, mapChat: undefined, mapMatches: [], mapIndex: 0, editor: null,
  prefs: {temporary_layout:'settingTemporaryLayout', thinking_display:'settingThinkingDisplay',
    message_map:'settingMessageMap', browser:'settingBrowser',profile_photo:'settingPhoto',profile_full_name:'settingFullName',profile_name:'settingProfileName', profile_avatar:'settingProfileAvatar'},
  isTemporary() { const s = App.state; return s.current && s.current.id ? !!s.current.temporary : !!s.tempMode; },
  init() {
    document.querySelectorAll('[data-icon]').forEach(e => e.insertAdjacentHTML('afterbegin', svg(e.dataset.icon, 18)));
    $('#collapseBtn').innerHTML = svg('panelleft', 18); $('#collapseBtn').title = 'Barra sinistra';
    $('#collapseBtn').setAttribute('aria-label','Barra sinistra');
    for (const [id,key,min,max,sign] of [['resizeLeft','sidebar_left_width',200,420,1],['resizeRight','sidebar_right_width',240,460,-1]]) {
      const handle = document.getElementById(id), prop = sign === 1 ? '--left-width' : '--right-width';
      const left = id === 'resizeLeft';
      const sidebar = handle.parentElement;
      const startWidth = () => left ? sidebar.offsetWidth :
        parseInt(getComputedStyle(document.documentElement).getPropertyValue(prop));
      const limit = () => {
        if (!left) return max;
        // Il limite in vw protegge la chat nelle finestre intermedie.
        const cap = parseFloat(getComputedStyle(sidebar).maxWidth);
        return Number.isFinite(cap) ? Math.min(max, Math.round(cap)) : max;
      };
      const apply = (value, upper) => {
        value = Math.max(min, Math.min(upper, Math.round(value)));
        document.documentElement.style.setProperty(prop, value+'px');
        handle.setAttribute('aria-valuenow',value);
        return value;
      };
      handle.setAttribute('aria-valuemin',min);
      handle.setAttribute('aria-valuemax',max);
      if (left) {
        const syncWidth = () => {
          if (window.innerWidth <= 900 || !sidebar.offsetWidth) return;
          handle.setAttribute('aria-valuemax',limit());
          handle.setAttribute('aria-valuenow',sidebar.offsetWidth);
        };
        this.leftObserver = new ResizeObserver(syncWidth);
        this.leftObserver.observe(sidebar);
        window.addEventListener('resize',syncWidth);
      }
      handle.addEventListener('pointerdown', e => {
        if(e.button !== 0) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        const initial = startWidth(), upper = limit(), x = e.clientX;
        const previous = document.documentElement.style.getPropertyValue(prop);
        let current = initial;
        document.body.classList.add('resizing');
        const move = ev => {
          if (ev.pointerId === e.pointerId) current = apply(initial+(ev.clientX-x)*sign, upper);
        };
        const end = ev => {
          if (ev.pointerId !== e.pointerId) return;
          handle.removeEventListener('pointermove',move);
          for (const type of endings) handle.removeEventListener(type,end);
          document.body.classList.remove('resizing');
          // Un gesto senza spostamento visibile conserva la preferenza per schermi grandi.
          if (left && (current === initial || ev.type !== 'pointerup')) {
            document.documentElement.style.setProperty(prop,previous);
            handle.setAttribute('aria-valuenow',initial);
          } else if (current !== initial) Settings.persist({[key]:current});
        };
        const endings = ['pointerup','pointercancel','lostpointercapture'];
        handle.addEventListener('pointermove',move);
        for (const type of endings) handle.addEventListener(type,end);
      });
      handle.addEventListener('keydown', e => {
        if (!['ArrowLeft','ArrowRight'].includes(e.key)) return;
        e.preventDefault();
        const initial = startWidth(), upper = limit();
        const next = initial + (e.key === 'ArrowRight' ? 10 : -10)*sign;
        if (left && (next > initial ? initial >= upper : initial <= min)) return;
        Settings.persist({[key]:apply(next,upper)});
      });
    }
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=> {if(App.state.settings.theme==='system')UI.setTheme('system',false);});
    window.addEventListener('resize', () => UI.syncSidebarFocus());
    $('#modelSelect').addEventListener('change',()=>this.modelChanged());
    $('#chatContainer').addEventListener('scroll',Utils.throttle(()=>this.highlightMap(),100),{passive:true});
    $('#mapQuery').addEventListener('input',()=>{this.mapIndex=0;this.renderMap();if(this.mapMatches.length)this.stepMap(0);});
    $('#mapQuery').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();this.stepMap(e.shiftKey?-1:1);}});
    document.addEventListener('click', event => {
      if (!event.target.closest('#toolsMenu,#toolsToggle')) this.closeTools();

      if (event.target.id === 'modelPicker') Modals.close('modelPicker');
    });
    document.addEventListener('focusin', event => {
      if (!event.target.closest('#toolsMenu,#toolsToggle')) this.closeTools();

    });
  },
  fillSettings(){for(const [key,id] of Object.entries(this.prefs))document.getElementById(id).value=App.state.settings[key] ?? '';},
  settingsValues(){return Object.fromEntries(Object.entries(this.prefs).map(([k,id])=>[k,document.getElementById(id).value]));},
  applyPreferences(){const s=App.state.settings; for(const [key,prop,id,defaultValue] of [['sidebar_left_width','--left-width','resizeLeft',260],['sidebar_right_width','--right-width','resizeRight',300]]){const val=s[key]||defaultValue;document.documentElement.style.setProperty(prop,val+'px');document.getElementById(id).setAttribute('aria-valuenow',val);}this.syncLayout();this.updateThinking();this.renderMap();},
  syncLayout(){
    const temp=this.isTemporary(), mode=App.state.settings.temporary_layout||'both', sb=$('#sidebar'), ov=$('#overlayBg');
    if(temp&&!this.normalLayout){
      this.normalLayout={collapsed:sb.classList.contains('collapsed'),open:sb.classList.contains('open'),right:this.right};
      if(mode!=='none'){sb.classList.add('collapsed');sb.classList.remove('open');ov.classList.remove('show');}
      if(mode==='both')this.right=false;
    }else if(!temp&&this.normalLayout){
      const saved=this.normalLayout;this.normalLayout=null;
      sb.classList.toggle('collapsed',saved.collapsed);sb.classList.toggle('open',saved.open);ov.classList.toggle('show',saved.open);this.right=saved.right;
    }
    document.body.classList.remove('workspace-hide-left');
    UI.syncSidebarFocus();
    $('#sessionPanel').hidden=!this.right;
    $('#tempToggle').setAttribute('aria-pressed',String(temp));
    $('#sessionToggle').setAttribute('aria-expanded',String(this.right));
    $('#sessionToggle').disabled=false; $('#collapseBtn').disabled=false;
    if(!$('#sessionPanel').hidden&&!this.sessionTimer)this.sessionTimer=setInterval(()=>Models.refresh(true),10000);
    if($('#sessionPanel').hidden&&this.sessionTimer){clearInterval(this.sessionTimer);this.sessionTimer=null;}
  },
  async toggleTemporary(){this.managementOverride=false;if(this.isTemporary())await Chats.new();else await Chats.newTemp();this.syncLayout();},
  toggleRight(){this.right=!this.right;if(!this.right){this.managementOverride=false;if($('#sessionPanel').contains(document.activeElement))$('#sessionToggle').focus();}this.syncLayout();if(this.right){this.renderSession();Models.refresh(true);}},
  showRightTab(tab){this.rightTab=tab;$('#sessionBody').hidden=tab!=='session';$('#modelsPanel').hidden=tab!=='models';$('#sessionTab').setAttribute('aria-pressed',String(tab==='session'));$('#modelsTab').setAttribute('aria-pressed',String(tab==='models'));if(tab==='session')this.renderSession();else Models.render();},
  openManagement(){this.syncLayout();this.right=true;this.showRightTab('models');this.syncLayout();},
  updateThemeIcon(){const b=$('#themeToggle');const theme=document.documentElement.dataset.theme;const dark=theme==='dark'||(theme==='custom'&&Utils.luminance(App.state.settings.color_bg||'#101010')<.5);b.innerHTML=svg(dark?'moon':'sun',18);b.title='Tema '+(dark?'scuro':'chiaro')+' — passa al '+(dark?'chiaro':'scuro');b.setAttribute('aria-label',b.title);},
  updatePersonaIcon(){const b=$('#personaToggle'),s=$('#personaSelect');b.title='Persona: '+(s.selectedOptions[0]?.textContent||'Predefinito');b.setAttribute('aria-label',b.title);b.classList.toggle('persona-active',!!s.value);$('#personaLabel').textContent=s.value?b.title:'Persone';},
  togglePersonas(){if(App.state.streaming)return Toast.show('Attendi la fine della risposta.','warn');const m=$('#personaMenu');if(!m.hidden){this.closePersonas();return;}m.replaceChildren();for(const o of $('#personaSelect').options){const b=document.createElement('button');b.type='button';b.textContent=o.textContent;b.setAttribute('aria-pressed',String(o.selected));if(o.selected)b.insertAdjacentHTML('beforeend',svg('check',15));b.onclick=async()=>{this.closePersonas();await UI.setPersona(o.value?Number(o.value):null);this.updatePersonaIcon();$('#personaToggle').focus();};m.append(b);}const manage=document.createElement('button');manage.textContent='Gestisci persone';manage.className='manage-personas';manage.onclick=()=>{this.closeTools(true);Modals.openSettings('personas');};m.append(manage);m.hidden=false;$('#personaToggle').setAttribute('aria-expanded','true');m.querySelector('button')?.focus();},
  closePersonas(){const m=$('#personaMenu');m.hidden=true;$('#personaToggle').setAttribute('aria-expanded','false');},
  closeTransient() {

    if (!$('#personaMenu').hidden) { this.closePersonas(); $('#personaToggle').focus(); return true; }
    if (!$('#toolsMenu').hidden) { this.closeTools(true); return true; }
    if (this.editor) { this.cancelEdit(true); return true; }
    if (this.mapOpen) { this.toggleMapSearch(false); return true; }
    return false;
  },
  beginEdit(id,draft){const chat=App.state.current;if(!chat||App.state.streaming)return;const msg=chat.messages.find(m=>String(m.id)===String(id)&&m.role==='user'&&typeof m.id==='number');if(!msg)return;this.cancelEdit();const el=[...document.querySelectorAll('#chatInner .message.user')].find(e=>e.dataset.id===String(id));if(!el)return;const body=el.querySelector('.user-text'),actions=el.querySelector('.msg-actions');const form=document.createElement('form');form.className='inline-edit';form.innerHTML='<textarea aria-label="Modifica messaggio" rows="2"></textarea><div class="inline-edit-actions"><button type="button" class="btn btn-secondary">Annulla</button><button type="submit" class="btn btn-primary">Invia</button></div>';const input=form.querySelector('textarea'),cancel=form.querySelector('[type=button]'),send=form.querySelector('[type=submit]');input.value=draft??msg.content;body.hidden=true;actions.hidden=true;el.classList.add('editing');body.after(form);this.editor={chat,msg,el,body,actions,form};const resize=()=>{input.style.height='0px';input.style.height=Math.max(42,Math.min(300,input.scrollHeight))+'px';send.disabled=!input.value.trim()||input.value.trim()===msg.content.trim();};input.addEventListener('input',resize);resize();cancel.onclick=()=>this.cancelEdit(true);form.onsubmit=async e=>{e.preventDefault();if(send.disabled||App.state.streaming||App.state.current!==chat)return;const text=input.value.trim();if(chat.messages.indexOf(msg)<chat.messages.length-1&&!await Dialog.confirm('Modifica messaggio','I messaggi successivi verranno sostituiti da una nuova risposta. Gli allegati di questo messaggio saranno conservati.','Invia',true))return;if(App.state.current!==chat||App.state.streaming||this.editor?.form!==form)return;if(!UI.selectedModel())return Toast.show('Nessun modello disponibile.','error');await Chats.submitEdit(chat,msg,text,form);};input.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();this.cancelEdit(true);}else if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();if(!send.disabled)form.requestSubmit();}});input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);requestAnimationFrame(()=>{if(this.editor?.form===form)form.scrollIntoView({block:'center',behavior:'instant'});});},
  cancelEdit(focus=false){const ed=this.editor;if(!ed)return;this.editor=null;ed.form.remove();ed.body.hidden=false;ed.actions.hidden=false;ed.el.classList.remove('editing');if(focus)ed.actions.querySelector('button')?.focus();},
  toggleTools() {
    const menu = $('#toolsMenu');
    if (!menu.hidden) { this.closeTools(true); return; }

    menu.hidden = false;
    $('#toolsToggle').setAttribute('aria-expanded', 'true');
    menu.querySelector('button').focus();
  },
  closeTools(restore = false) {
    if ($('#toolsMenu').hidden) return;
    if (restore) $('#toolsToggle').focus();
    this.closePersonas();
    $('#toolsMenu').hidden = true;
    $('#toolsToggle').setAttribute('aria-expanded', 'false');
  },
  openSlash(){this.closeTools(true);const i=$('#input');if(i.value.trim() && !i.value.startsWith('/')){Commands.open();return;}i.value='/';i.focus();UI.autoResize();Slash.dismissed=null;Slash.update();},
  providerProfile(name){return (App.state.settings.provider_profiles||[]).find(p=>name?.startsWith('!'+p.provider+':'+p.id+':'));},
  providerLabel(name){if(!name?.startsWith('!'))return name;const p=this.providerProfile(name);return name.slice(1).replace(':',' / ').replace(':',' · ')+(p?(new URL(p.url).hostname.match(/^(localhost|127\.0\.0\.1|\[::1\])$/)?' (loopback)':' (remoto)'):' (non configurato)');},
  async approveProvider(name){
    if(!App.state.models.includes(name)){
      Toast.show('Modello non disponibile. Aggiorna l’elenco o scegli un altro modello.','warn');
      return false;
    }
    if(!name?.startsWith('!')){
      const url=App.state.settings.ollama_url;
      if(!url || ['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname))return true;
      if(!url.startsWith('https://')){Toast.show('Ollama remoto richiede HTTPS. Controlla le impostazioni.','error');return false;}
      return await Dialog.confirm('Invio a Ollama remoto',url+' riceverà il contesto, inclusi eventuali messaggi, ricordi, documenti e immagini. Procedere?', 'Invia') ? url : false;
    }
    const p=this.providerProfile(name);if(!p){Toast.show('Collegamento non configurato.','error');return false;}return (await Dialog.confirm('Invio al provider',p.url+' riceverà il contesto previsto (cronologia, eventuali memoria, RAG, immagini e codice). Un server anche locale può inoltrare i dati; possibili costi API.','Invia'))?p.url:false;},
  clearCapabilities(){this.cloudModels.clear();this.caps.clear();this.contextLimits?.clear();this.capEpoch=(this.capEpoch||0)+1;},
  async getCapabilities(name){if(!name || !App.state.models.includes(name))return null;if(this.caps.has(name))return this.caps.get(name);const epoch=this.capEpoch||0;try{const r=await Net.get('/api/models/details?model='+encodeURIComponent(name));if(epoch!==(this.capEpoch||0)||!App.state.models.includes(name))return null;const caps=Array.isArray(r.capabilities)?r.capabilities:null;const limit=Number.isInteger(r.context_length)&&r.context_length>0?r.context_length:null;if(r.cloud)this.cloudModels.add(name);this.caps.set(name,caps);(this.contextLimits??=new Map()).set(name,limit);return caps;}catch(e){return null;}},
  async modelChanged(){const name=UI.selectedModel(), seq=this.modelSeq=(this.modelSeq||0)+1;if(App.state.lastContext?.plan?.model&&App.state.lastContext.plan.model!==name)App.state.lastContext=null;$('#activeModelName').textContent=name?this.providerLabel(name)+(App.state.models.includes(name)?'':' · Non disponibile'):'Seleziona un modello';UI.updateSendBtn();Models.updateBadge();this.updateThinking();UI.updateContext();await this.getCapabilities(name);if(seq!==this.modelSeq||name!==UI.selectedModel())return;Models.updateBadge();UI.updateContext();this.updateThinking();await Notes.refreshContext();},
  updateThinking() {
    const button = $('#thinkToggle'), name = UI.selectedModel(), caps = this.caps.get(name);
    const mode = Projects.effective().think || 'spento';
    const project = Projects.current()?.parameters?.think;
    const unsupported = !name ? 'Seleziona un modello.' : name.startsWith('!')
      ? 'Il provider selezionato non espone Thinking.'
      : Array.isArray(caps) && !caps.includes('thinking') ? 'Il modello non dichiara il supporto per Thinking.' : '';
    $('#visionBadge').hidden = !caps?.includes('vision');
    const reason = unsupported || (project ? 'Thinking è configurato nel progetto.'
      : caps == null ? 'Il supporto del modello è da verificare.' : '');
    button.title = reason || 'Thinking globale · '+mode+' · Alcuni modelli impongono il ragionamento.';
    button.setAttribute('aria-label', 'Thinking · '+button.title);
    button.setAttribute('aria-pressed',String(!unsupported && mode==='acceso'));
    button.setAttribute('aria-disabled',String(!!(unsupported||project)));
  },
  async toggleThinking() {
    const b=$('#thinkToggle');
    if(App.state.streaming || this.savingThink)return;
    if(b.getAttribute('aria-disabled')==='true')return Toast.show(b.title,'warn');
    this.savingThink=true;
    try {
      await Settings.persist({think:Projects.effective().think==='acceso'?'spento':'acceso'});
      this.updateThinking();
      this.renderSession();
    } finally {this.savingThink=false;}
  },
  destination(name){
    if(name?.startsWith('!'))return 'Provider compatibile';
    if(this.cloudModels.has(name)||/[:-]cloud$/i.test(name))return 'Ollama Cloud';
    const host=new URL(App.state.settings.ollama_url||'http://localhost').hostname;
    return ['localhost','127.0.0.1','[::1]'].includes(host)?'':'Ollama remoto';
  },
  async openModels(){
    this.closePersonas();
    this.closeTools();
    if(App.state.streaming)return Toast.show('Attendi la fine della risposta.','warn');
    $('#modelFilter').value='';
    Modals.open('modelPicker');
    this.filterModels(document.querySelector('#modelPicker [data-place="all"]'));
    $('#modelFilter').focus();
    await this.refreshPicker();
  },
  async refreshPicker(reload=false){
    if(reload){await App.refreshModels(true);this.renderModels();}
    await Models.refresh(true);
    this.renderModels();
    await Promise.all(App.state.models.map(n=>this.getCapabilities(n)));
    if($('#modelPicker').classList.contains('show'))this.renderModels();
  },
  filterModels(button){
    document.querySelectorAll('#modelPicker [data-place]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
    this.modelPlace=button.dataset.place;
    this.renderModels();
  },
  renderModels(){
    const target=$('#modelCards'),query=$('#modelFilter').value.trim().toLowerCase();
    const installed=Models.data?.error?[]:Models.data?.installed||[],focused=target.contains(document.activeElement)?document.activeElement.dataset.model:null;
    const labels={vision:'Immagini',tools:'Strumenti',thinking:'Ragionamento',completion:'Testo',embedding:'Embedding'};
    target.replaceChildren();
    const selectedName=UI.selectedModel(), error=App.state.modelsError;
    const note=text=>{
      const el=document.createElement('p');
      el.className='desc';
      el.textContent=text;
      target.append(el);
    };
    if(error)note(error.kind==='catalog'?'Elenco non raggiungibile. Riprova con Aggiorna elenco.':
      'Elenco Ollama non disponibile. Controlla il server e aggiorna l’elenco.');
    if(selectedName && !App.state.models.includes(selectedName))
      note('Selezione non disponibile · '+this.providerLabel(selectedName)+'. Scegli un altro modello o aggiorna l’elenco.');
    for(const name of App.state.models){
      const where=this.destination(name);
      const group=where?'external':'local';
      if(this.modelPlace && this.modelPlace!=='all' && this.modelPlace!==group)continue;
      const title=this.providerLabel(name);

      const d=installed.find(m=>m.name===name),caps=this.caps.get(name)||[];
      const project=Projects.current();
      const scope=project?.model===name?'Predefinito del progetto':
        App.state.settings.default_model===name?'Predefinito generale':'';
      const details=[scope,d?.size?Utils.bytes(d.size):'',d?.parameter_size,d?.quantization,...caps.map(c=>labels[c]||c)].filter(Boolean);
      const limit=this.contextLimits?.get(name);
      if(limit)details.push('Contesto dichiarato · '+Utils.fmt(limit)+' token');
      const text=[name,title,where||'Ollama locale',...caps,...details].join(' ').toLowerCase();
      if(!query.split(/\s+/).every(word=>text.includes(word)))continue;
      const b=document.createElement('button');
      b.className='model-card';
      b.dataset.model=name;
      const selected=name===UI.selectedModel();
      b.setAttribute('aria-pressed',String(selected));
      b.innerHTML=svg(where?'globe':'cpu',20)+'<span><small class="model-location"></small><strong></strong><small></small></span>'+(selected?svg('check',16):'');
      b.querySelector('.model-location').textContent=where||'Ollama locale';
      b.querySelector('strong').textContent=title;
      b.querySelector('small:last-child').textContent=details.join(' · ')||'Dettagli non disponibili';
      b.onclick=()=>{UI.setModel(name);Modals.close('modelPicker');$('#modelDetailsBtn').focus();};
      target.append(b);
      if(name===focused)b.focus({preventScroll:true});
    }
    if(!target.querySelector('.model-card') && (!error || App.state.models.length))
      note(App.state.models.length?'Nessun modello corrispondente. Prova a cambiare filtro.':'Nessun modello configurato. Apri Gestisci modelli o aggiungi un provider.');
  },
  contextDetails(row){
    const st=App.state, preview=st.context?.model&&st.context.model!==UI.selectedModel()?null:st.context, actual=st.lastContext&&st.current?.id&&st.lastContext.chatId===st.current.id?st.lastContext.plan:null, c=actual||preview;
    if(!c)return ''; if(!c.smart)return c.rag_status?`<div class="desc">${RagUI.status(c.rag_status)}</div>`:''; const labels={instructions:'Istruzioni',memory:'Memoria',summary:'Riassunto',history:'Cronologia',important:'Importanti',attachments_and_overhead:'Allegati e separatori',rag:'Estratti RAG'};
    const items=Object.entries(c.breakdown||{}).map(([k,v])=>row(labels[k]||k,Utils.fmt(v))).join('');
    const last=st.current?.messages?.filter(m=>m.role==='ai').at(-1);
    const pins=(st.current?.messages||[]).filter(m=>m.important);
    const docs=(c.documents||[]).map(d=>`<div class="desc">${Utils.esc(d.name)} — ${d.mode==='full'?'Integrale':'Estratti '+d.sections+'/'+d.total_sections}</div>`).join('');
    const notes=(this.isTemporary()?[]:(c.memory_details||(st.memory?.notes||[]))).filter(n=>(c.memory_ids||[]).includes(n.id));
    const included=(st.current?.messages||[]).filter(m=>(c.message_ids||[]).includes(m.id));
    const bar=Object.entries(c.breakdown||{}).filter(([,v])=>v>0).map(([k,v])=>`<span class="ctx-segment ctx-${k}" style="flex:${Number(v)}" title="${Utils.esc(labels[k]||k)}: ${Utils.fmt(v)} token"></span>`).join('');
    return `<div class="context-details"><h3>${actual?'Ultima richiesta (stima)':'Contesto previsto (stima)'}</h3><div class="ctx-stack" aria-hidden="true">${bar}</div>${items}${row('Budget input',Utils.fmt(c.budget))}${row('Riserva generazione',Utils.fmt(c.reserve))}${row('Margine stima',Utils.fmt(c.margin))}${row('Risparmiati',Utils.fmt(c.saved))}${row('Messaggi esclusi',c.omitted_messages)}${row('Messaggi riassunti',c.summary_count)}${row('Ricordi usati',c.memory_ids.length+' / '+c.memory_total)}${row('Allegati usati',c.documents_used+' / '+c.documents_total)}${c.images_used?row('Immagini incluse',c.images_used)+row('Token immagini stimati',Utils.fmt(c.image_tokens_estimate)):''}${c.rag_status?row('RAG',RagUI.status(c.rag_status))+row('Blocchi RAG inclusi',c.rag_sources?.length||0)+row('Token RAG stimati',c.rag_tokens||0):''}${row('Token input misurati (ultima risposta)',last?.prompt_tokens)}${c.blocked?`<div class="desc">${Utils.esc(c.blocked)}</div>`:''}<details data-context-details="sources"><summary>Ricordi e allegati inclusi</summary>${notes.map(n=>`<div class="desc">${Utils.esc(n.text)}</div>`).join('')}${docs||''}</details><details data-context-details="included"><summary>Messaggi inclusi (${included.length})</summary>${included.map(m=>`<button class="btn btn-secondary important-jump" onclick="Workspace.jumpImportant(${m.id})">${Utils.esc((m.role==='user'?'Tu: ':'IA: ')+m.content.slice(0,100))}</button>`).join('')}</details><details data-context-details="pins"><summary>Messaggi importanti (${pins.length})</summary>${pins.map(m=>`<button class="btn btn-secondary important-jump" onclick="Workspace.jumpImportant(${m.id})">${Utils.esc(m.content.slice(0,100))}</button>`).join('')}</details>${st.current?.id&&!st.current.temporary?'<div class="summary-actions"><button class="btn btn-secondary" onclick="Workspace.showSummary()">Visualizza riassunto</button><button class="btn btn-secondary" onclick="Workspace.generateSummary()">Genera / aggiorna riassunto</button><button class="btn btn-secondary" onclick="Workspace.clearSummary()">Rimuovi riassunto</button></div><div data-summary-text class="desc" aria-live="polite"></div>':''}</div>`;
  },
  jumpImportant(id){document.querySelector(`.message[data-id="${id}"]`)?.scrollIntoView({block:'center',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});},
  async pinMessage(id){const st=App.state,chat=st.current,m=chat?.messages.find(x=>x.id===id);if(!m||st.streaming)return;try{const r=await Net.put(`/api/messages/${id}/important`,{important:!m.important});if(st.current!==chat)return;m.important=r.important;st.lastContext=null;UI.rerenderMessage(m);await Notes.refreshContext();}catch(e){Toast.show(e.message,'error');}},
  async showSummary(){const chat=App.state.current;if(!chat?.id)return;try{const r=await Net.get(`/api/conversations/${chat.id}/summary`);if(App.state.current?.id===chat.id){this.summaryView={id:chat.id,text:r.summary?`${r.summary.ids.length} messaggi riassunti:\n${r.summary.text}`:'Nessun riassunto disponibile.'};this.renderSession();}}catch(e){Toast.show(e.message,'error');}},
  async generateSummary(){const st=App.state,chat=st.current;if(!chat?.id||chat.temporary||st.streaming||this.summaryBusy)return;const model=UI.selectedModel();if(!model)return Toast.show('Seleziona un modello.','warn');const approved=await this.approveProvider(model);if(!approved||st.current!==chat||st.streaming||UI.selectedModel()!==model)return;this.summaryBusy=true;this.summaryView=null;UI.setInfo('Generazione manuale del riassunto…');try{const r=await Net.post(`/api/conversations/${chat.id}/summary`,{model,provider_confirm:approved});if(st.current?.id===chat.id){st.context=r.context;st.lastContext=null;UI.updateContext();await this.showSummary();}Toast.show('Riassunto aggiornato','success');}catch(e){Toast.show(e.message,'error',5000);}finally{this.summaryBusy=false;UI.setInfo('');}},
  async clearSummary(){const st=App.state,chat=st.current;if(!chat?.id||st.streaming||this.summaryBusy)return;if(!await Dialog.confirm('Rimuovi riassunto','La cronologia originale resta invariata.','Rimuovi',true))return;try{await Net.del(`/api/conversations/${chat.id}/summary`);if(st.current?.id===chat.id){st.lastContext=null;this.summaryView=null;await Notes.refreshContext();}Toast.show('Riassunto rimosso','success');}catch(e){Toast.show(e.message,'error');}},
  renderSession() {
    const target = $('#sessionBody');
    if (!target || $('#sessionPanel').hidden) return;
    const previous = new Map([...target.querySelectorAll('details[data-context-details]')]
      .map(detail => [detail.dataset.contextDetails, detail.open]));
    const active = document.activeElement;
    const focusKey = target.contains(active)
      ? [active.closest('details')?.dataset.contextDetails, active.tagName, active.textContent] : null;
    const state = App.state, name = UI.selectedModel(), data = Models.data;
    const loaded = data && !data.error ? data.running.find(item => item.name === name) : null;
    const model = data && !data.error ? data.installed.find(item => item.name === name) : null;
    const messages = state.current?.messages || [];
    const last = messages.findLast(message => message.role === 'ai' && !message.streaming);
    const context = this.context, project = Projects.current(), effective = Projects.effective(), web = WebUI.prefs();
    const row = (label, value) => `<div class="session-row"><span>${label}</span><strong>${Utils.esc(String(value ?? '—'))}</strong></div>`;
    const details = (id, label, content, open = false) =>
      `<details data-context-details="${id}"${open ? ' open' : ''}><summary>${label}</summary>${content}</details>`;
    const provider = !name ? null : name.startsWith('!')
      ? this.providerProfile(name)?.provider || 'Non configurato' : 'Ollama';
    const projectSection = project ? details('project', 'Progetto e documenti',
      row('Nome', project.name) + row('Memoria', Projects.modeLabel(project.memory_mode)) +
      '<button class="btn btn-secondary" onclick="Projects.notes(Projects.current().id)">Ricordi del progetto</button> ' +
      '<button class="btn btn-secondary" onclick="RagUI.open(Projects.current().id)">Documenti</button>') : '';
    const temporary = this.isTemporary() ? row('Memoria personale', 'Disattivata') +
      row('Archivio temporaneo (totale)', state.temporaryBytes == null ? 'In attesa' : Utils.bytes(state.temporaryBytes)) +
      row('Soglia RAM', state.settings.temporary_ram_mib ? Utils.fmt(state.settings.temporary_ram_mib) + ' MiB' : 'Nessuna') : '';
    const budget = context ? `<progress aria-label="Contesto stimato" max="${context.limit}" value="${Math.min(context.limit, context.used)}"></progress>` +
      row('Token stimati', Utils.fmt(context.used) + ' / ' + Utils.fmt(context.limit)) +
      (context.configured_limit !== context.limit ? row('Contesto configurato', Utils.fmt(context.configured_limit)) : '') +
      row('Limite dichiarato', context.model_limit == null ? 'Non verificato' : Utils.fmt(context.model_limit)) : '';
    const destination=name?this.destination(name):'';
    const ollamaStats=provider==='Ollama' && destination!=='Ollama Cloud';
    const missing=name && !state.models.includes(name);
    const status=missing?'Non disponibile':ollamaStats && data?.error?'Stato Ollama non disponibile':'';
    const memory=value=>value==null?'Non disponibile':Utils.bytes(value);
    target.innerHTML = row('Modello', this.providerLabel(name) || '—') +
      (name?row('Destinazione',destination||'Ollama locale'):'') +
      (status?row('Stato',status):'') + row('Thinking', effective.think) +
      row('Web', web.enabled ? WebUI.operationLabel(web.operation) : 'Disattivata') +
      details('context', 'Contesto', budget + temporary + row('Messaggi', messages.length) +
        row('Persona', $('#personaSelect').selectedOptions[0]?.textContent) +
        details('plan', 'Dettagli del contesto, memoria e RAG', this.contextDetails(row)), true) +
      projectSection +
      details('web', 'Fonti web', row('Fonti dell’ultima risposta', last?.web?.sources?.length) +
        '<button class="btn btn-secondary" onclick="WebUI.open()">Opzioni Web della chat</button>') +
      details('model', 'Dettagli del modello', row('Provider', provider) +
        row('Dimensione', model?.size ? Utils.bytes(model.size) : 'Non disponibile') +
        row('RAM', loaded ? memory(loaded.ram) : ollamaStats && model && !missing ? 'Non caricato' : 'Non disponibile') +
        row('VRAM', memory(loaded?.size_vram))) +
      details('stats', 'Ultima risposta', row('Token generati', last?.eval_tokens) + row('Token/s', last?.tok_s) +
        row('Durata', last?.total_ms == null ? null : (last.total_ms / 1000).toFixed(2) + ' s') +
        row('Caricamento', last?.load_ms == null ? null : (last.load_ms / 1000).toFixed(2) + ' s')) +
      details('parameters', 'Parametri', row('Temperatura', effective.temperature) +
        row('Limite risposta', effective.max_tokens || (state.settings.smart_context !== false ? 'Automatico' : 'Nessun limite')) +
        `<button class="btn btn-secondary" onclick="Projects.current()?Projects.edit(Projects.current().id):Modals.openSettings('chat')">Modifica parametri</button>`);
    for (const detail of target.querySelectorAll('details[data-context-details]')) {
      if (previous.has(detail.dataset.contextDetails)) detail.open = previous.get(detail.dataset.contextDetails);
    }
    const summary = target.querySelector('[data-summary-text]');
    if (summary && this.summaryView?.id === state.current?.id) summary.textContent = this.summaryView.text;
    if (focusKey) {
      const replacement = [...target.querySelectorAll('button, summary')].find(element =>
        element.closest('details')?.dataset.contextDetails === focusKey[0] &&
        element.tagName === focusKey[1] && element.textContent === focusKey[2]);
      (replacement || $('#sessionTab')).focus({preventScroll: true});
    }
  },
  mapEntries(){const chat=App.state.current;const msgs=chat?.messages||[];const nodes=new Map([...document.querySelectorAll('#chatInner .message.user')].map(n=>[n.dataset.id,n]));return msgs.filter(m=>m.role==='user').map(m=>({msg:m,el:nodes.get(String(m.id))})).filter(x=>x.el);},
  normalizeMap(text){return String(text||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('it');},
  toggleMapSearch(force){this.mapChat=App.state.current;this.mapOpen=force===undefined?!this.mapOpen:force;$('#mapSearch').hidden=!this.mapOpen;$('#findMessagesBtn').setAttribute('aria-expanded',String(this.mapOpen));if(!this.mapOpen){$('#mapQuery').value='';this.mapIndex=0;document.querySelectorAll('.map-hit').forEach(n=>n.classList.remove('map-hit'));}this.renderMap();if(this.mapOpen)$('#mapQuery').focus();else $('#findMessagesBtn').focus();},
  renderMap(){const nav=$('#messageMap');if(!nav)return;const chat=App.state.current;if(this.mapChat!==chat){this.mapChat=chat;this.managementOverride=false;this.mapOpen=false;this.mapIndex=0;$('#mapQuery').value='';$('#mapSearch').hidden=true;$('#findMessagesBtn').setAttribute('aria-expanded','false');}const entries=this.mapEntries(),mode=App.state.settings.message_map||'auto';const q=this.normalizeMap($('#mapQuery').value.trim());this.mapMatches=entries.filter(x=>!q||this.normalizeMap(x.msg.content).includes(q));this.mapIndex=Math.max(0,Math.min(this.mapIndex,this.mapMatches.length-1));nav.hidden=!this.mapOpen&&(mode==='off'||entries.length===0);nav.classList.toggle('hover-only',mode==='hover'&&!this.mapOpen);nav.classList.toggle('search-open',this.mapOpen);const target=$('#mapItems');target.replaceChildren();for(const [i,x] of this.mapMatches.entries()){const b=document.createElement('button');b.type='button';b.className='map-item';const text=(x.msg.content||'').trim().replace(/\s+/g,' ');b.title=text||'Messaggio con allegato';b.setAttribute('aria-label',`Messaggio ${i+1}: ${b.title}`);const label=document.createElement('span');label.className='map-label';label.textContent=text||'Allegato';b.append(label);const mark=document.createElement('span');mark.className='map-mark';b.append(mark);b.onclick=()=>{this.mapIndex=i;this.jumpMap(x);};target.append(b);}$('#mapCount').textContent=this.mapMatches.length?`${this.mapIndex+1} / ${this.mapMatches.length}`:'Nessun risultato';for(const b of $('#mapSearch').querySelectorAll('.map-search-nav button'))b.disabled=!this.mapMatches.length;if(this.mapOpen&&!this.mapMatches.length){const e=document.createElement('div');e.className='map-empty';e.textContent='Nessun tuo messaggio corrispondente.';target.append(e);}this.highlightMap();},
  jumpMap(entry){if(!entry)return;entry.el.scrollIntoView({block:'center',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});for(const n of document.querySelectorAll('.message.map-hit'))n.classList.remove('map-hit');entry.el.classList.add('map-hit');clearTimeout(this.mapFlash);this.mapFlash=setTimeout(()=>entry.el.classList.remove('map-hit'),1800);$('#mapCount').textContent=`${this.mapIndex+1} / ${this.mapMatches.length}`;this.highlightMap();},
  stepMap(dir){const n=this.mapMatches.length;if(!n)return;this.mapIndex=(this.mapIndex+dir+n)%n;this.jumpMap(this.mapMatches[this.mapIndex]);},
  highlightMap(){const nav=$('#messageMap');if(!nav||nav.hidden)return;let i=this.mapIndex;if(!this.mapOpen){const top=$('#chatContainer').getBoundingClientRect().top;i=0;this.mapMatches.forEach((x,j)=>{if(x.el.getBoundingClientRect().top<=top+90)i=j;});}[...$('#mapItems').querySelectorAll('button')].forEach((b,j)=>{b.classList.toggle('active',i===j);b.setAttribute('aria-current',i===j?'true':'false');});}
};
