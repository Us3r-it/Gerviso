'use strict';
/* Gerviso — settings.js */
const CTX_CHOICES = [512, 1024, 2048, 4096, 8192, 12288, 16384, 32768, 65536, 131072, 262144, 524288, 1048576];

const Settings = {
  async persist(values) {
    try {
      const r = await Net.put('/api/config', values);
      App.state.settings = r.config;
    } catch (e) { Toast.show(e.message, 'error'); }
  },

  fillSelect(sel, values, current, labeler) {
    const list = values.includes(current) ? values : [current, ...values];
    sel.innerHTML = list.map(v => `<option value="${Utils.esc(v)}">${Utils.esc(labeler ? labeler(v) : v)}</option>`).join('');
    sel.value = current;
  },

  paintPhoto(){
    const sample=$('#photoSample'), data=$('#settingPhoto').value;
    if(data){
      const img=new Image();img.alt='Anteprima del profilo';img.src='data:image/png;base64,'+data;
      sample.replaceChildren(img);
    }else sample.innerHTML=svg($('#settingProfileAvatar').value,32);
    $('#settingProfileAvatar').disabled=!!data;
  },
  resetPhoto(){
    this.photoTicket={};$('#settingPhoto').value='';$('#settingProfileAvatar').value='user';this.paintPhoto();
  },
  async choosePhoto(input){
    const file=input.files[0];input.value='';if(!file)return;
    const ticket=this.photoTicket={};
    let bitmap;
    try{
      if(file.size>5*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error();
      bitmap=await createImageBitmap(file);
      if(this.photoTicket!==ticket)return;
      const canvas=document.createElement('canvas');canvas.width=canvas.height=112;
      const {width:w,height:h}=bitmap, side=Math.min(w,h);
      canvas.getContext('2d').drawImage(bitmap,(w-side)/2,(h-side)/2,side,side,0,0,112,112);
      $('#settingPhoto').value=canvas.toDataURL('image/png').split(',')[1];this.paintPhoto();
    }catch{Toast.show('Scegli un’immagine PNG, JPEG o WebP fino a 5 MB.','warn');}
    finally{bitmap?.close();}
  },

  open(tab) {
    const s = App.state.settings, st = App.state;
    const ram=$("#settingTemporaryRam"); if(!Array.from(ram.options).some(o=>Number(o.value)===s.temporary_ram_mib)){ram.add(new Option(s.temporary_ram_mib+" MiB",s.temporary_ram_mib));} ram.value=String(s.temporary_ram_mib||0);
    $('#settingOllamaUrl').value = s.ollama_url;
    this.loadProviders();
    this.fillSelect($('#settingKeepAlive'),Object.keys(KEEP_ALIVE_LABELS),s.keep_alive,v=>KEEP_ALIVE_LABELS[v]);
    this.fillSelect($('#settingModel'), ['',...st.models], s.default_model,
                    m => !m?'Nessuno':Workspace.providerLabel(m)+(st.models.includes(m)?'':' (non disponibile)'));
    this.fillSelect($('#settingCtx'), CTX_CHOICES, s.num_ctx, v => Utils.fmt(v));
    let requestedContext=String(s.num_ctx);
    const sel=$('#settingCtx'), restore=$('#restoreCtx');
    restore.hidden=true;
    sel.onchange=()=>{
      requestedContext=sel.value;
      restore.hidden=true;
    };
    restore.onclick=()=>{
      if(this.ctxPending || restore.hidden)return;
      sel.value=requestedContext;
      restore.hidden=true;
      sel.focus();
    };
    const updateCtxHint=async()=>{
      const name=$('#settingModel').value, seq=this.ctxSeq=(this.ctxSeq||0)+1;
      this.ctxPending=true;
      restore.hidden=true;
      await Workspace.getCapabilities(name);
      if(seq!==this.ctxSeq || name!==$('#settingModel').value)return;
      this.ctxPending=false;
      const cap=Workspace.contextLimits?.get(name);
      if(!name)sel.value=requestedContext;
      for(const opt of sel.options)opt.disabled=cap!=null && Number(opt.value)>cap;
      let hint=cap!=null?'Contesto dichiarato: '+Utils.fmt(cap)+' token. ':'Limite del modello non verificato. ';
      if(cap!=null && cap<512)hint+='Modello incompatibile con il minimo di 512 token. ';
      else if(cap!=null && Number(sel.value)>cap){
        sel.value=String(Math.max(...[...sel.options].filter(o=>!o.disabled).map(o=>Number(o.value))));
        hint+='Contesto ridotto automaticamente. ';
      }
      if(Number(requestedContext)>Number(sel.value) && cap>=Number(requestedContext)){
        restore.textContent='Ripristina '+Utils.fmt(Number(requestedContext))+' token';
        restore.hidden=false;
      }
      $('#settingCtxHint').textContent=hint+'Contesti grandi possono richiedere molta RAM.';
    };
    $('#settingModel').onchange=updateCtxHint;updateCtxHint();
    $('#settingThink').value = s.think;
    this.photoTicket={};
    this.fillSelect($('#settingBrowser'),['',...Object.keys(st.browsers)],s.browser||'',v=>v?st.browsers[v]||v+' (non disponibile)':'Browser di sistema');
    Workspace.fillSettings();
    this.paintPhoto();
    $("#settingSmartContext").checked = s.smart_context !== false;
    $("#settingMemoryEnabled").checked = s.memory_enabled !== false;
    $("#settingExternalMemory").checked = s.external_memory === true;
    $("#settingMemorySuggestions").checked = !!s.memory_suggestions;
    $("#settingAttachmentMode").value = s.attachment_mode || "auto";
    $('#settingSystemPrompt').value = s.system_prompt;
    // Le preferenze importate possono avere più decimali dei cursori.
    for(const [id,value] of [['settingTemp',s.temperature],['settingTopP',s.top_p],['settingRepeat',s.repeat_penalty]]){
      document.getElementById(id).step=Number(value.toFixed(2))===value?'0.01':'any';
    }
    $('#settingTemp').value = s.temperature;           $('#tempValue').textContent = s.temperature;
    $('#settingTopP').value = s.top_p;                 $('#topPValue').textContent = s.top_p;
    $('#settingRepeat').value = s.repeat_penalty;      $('#repeatValue').textContent = s.repeat_penalty;
    $('#settingMaxTokens').value = s.max_tokens;       this.showMax(s.max_tokens);
    $('#settingTheme').value = s.theme;
    $('#customColorsGroup').style.display = s.theme === 'custom' ? '' : 'none';
    $('#settingColorAccent').value = s.color_accent || '#60a5fa';
    $('#settingColorBg').value = s.color_bg || '#101010';
    $('#settingColorText').value = s.color_text || '#f5f5f5';
    $('#settingFontFamily').value = s.font_family || '';

    $('#settingLineNumbers').checked = !!s.line_numbers;
    $('#settingSendKey').value = s.send_key;
    $('#settingCompact').checked = !!s.compact;
    $('#settingColumn').value = s.column_width;        $('#colValue').textContent = s.column_width + 'px';
    $('#settingFontSize').value = s.font_size;         $('#fsValue').textContent = s.font_size + 'px';
    $('#dataPath').textContent = st.dataPath;
    $('#settingSaveMode').value = s.save_mode; $('#settingSaveDir').value = s.save_dir; this.showSaveDir();
    Personas.render(); Personas.new(); Notes.open(); Prompts.open();
    this.selectCategory(tab || 'profile');
  },

  // Index only built-in labels and destinations. Private values stay out of search.
  destinations() {
    const aliases = {
      settingBrowser:'browser generali apertura', settingProfileName:'nome saluto',
      settingTopP:'top p top-p', settingCtx:'token finestra cronologia', settingTemp:'temperatura fantasia',
      settingMaxTokens:'limite token', settingKeepAlive:'ram keep alive scarica',
      settingExternalMemory:'cloud privacy ollama', settingMemoryEnabled:'note ricordi',
      settingFontFamily:'font tipografia', settingFontSize:'font dimensioni',
      settingTheme:'colori scuro chiaro', settingAttachmentMode:'pdf immagini documenti',
      settingThink:'thinking ragionamento', settingOllamaUrl:'server connessione porta',
      settingSmartContext:'context manager', settingSendKey:'tastiera ctrl invio'
    };
    const items=[];
    for(const panel of document.querySelectorAll('#settingsModal [data-panel]')){
      const tab=panel.dataset.panel, category=panel.querySelector('h2').textContent;
      const add=(id,title,keywords='')=>items.push({tab,category,id,title,keywords});
      add('',category,tab==='web'?'motore keenable duckduckgo brave fonti filtri lingua api riserva cache':'');
      for(const field of panel.querySelectorAll(':is([id^="setting"],#providerSettings [id]):is(input,textarea,select)')){
        if(field.id==='settingSaveDir'||field.id.startsWith('settingColor')){
          add(field.id,field.getAttribute('aria-label'),field.id==='settingSaveDir'?'directory percorso download':'colore colori tema personalizzato');
          continue;
        }
        const label=field.labels?.[0];
        if(!label)continue;
        const title=Array.from(label.childNodes).filter(n=>n.nodeType===3).map(n=>n.textContent).join(' ').trim();
        if(title)add(field.id,title,aliases[field.id]);
      }
      if(tab==='profile')add('chooseProfilePhoto','Scegli foto','avatar immagine ripristina');
      if(tab==='chat')add('responseAdvanced','Parametri avanzati','campionamento');
      if(tab==='model')add('providerAdvanced','Configurazione avanzata provider','parametri api');
      if(tab==='model')add('providerSettings','Collegamenti ai provider','api chiave compatibile openai lm studio');
      if(tab==='tools')add('settingAttachmentMode','Menu Strumenti','deep research tool calling');
      if(tab==='personas'){
        add('personaName','Modifica persone','istruzioni');
        add('promptSearch','Libreria dei prompt','preferiti');
      }
      if(tab==='memory')add('noteSearch','Cerca nelle note','ricordi');
      if(tab==='data'){
        add('backupZip','Backup completo ZIP','ripristino copia sicurezza archivio');
        add('exportJson','Esporta dati personali','json chat');
        add('exportPrefs','Esporta le impostazioni','preferenze json');
        add('importPrefs','Importa le impostazioni','preferenze json');
        add('cleanIndex','Pulisci indice di ricerca');
      }
    }
    return items;
  },
  find(value){
    const normalize=s=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
    const words=normalize(value.trim()).split(/\s+/).filter(Boolean);
    const list=$('#settingsMatches');
    list.replaceChildren();
    $('#settingsResults').hidden=!words.length;
    const content=document.querySelector('.settings-content');
    content.classList.toggle('searching',!!words.length);
    content.scrollTop=0;
    if(!words.length)return;
    const phrase=words.join(' ');
    const priority=item=>{
      const title=normalize(item.title);
      if(title===phrase)return 0;
      if(title.startsWith(phrase))return 1;
      if(title.includes(phrase))return 2;
      if((' '+normalize(item.keywords)+' ').includes(' '+phrase+' '))return 3;
      return 4;
    };
    for(const item of this.destinations().sort((a,b)=>priority(a)-priority(b))){
      const text=normalize([item.category,item.title,item.keywords].join(' '));
      if(!words.every(w=>text.includes(w)))continue;
      const button=document.createElement('button');
      button.type='button';
      button.textContent=item.title;
      const section=document.createElement('small');
      section.textContent=item.id?item.category:'Sezione';
      button.append(section);
      button.onclick=()=>{
        this.selectCategory(item.tab);
        const field=document.getElementById(item.id)||document.querySelector('.tab-panel.active h2');
        for(let el=field;el;el=el.parentElement)if(el.tagName==='DETAILS')el.open=true;
        let target=field.tagName==='DETAILS'?field.querySelector('summary'):field;
        // I risultati non cambiano tema o cartella senza una scelta esplicita.
        if(field.id.startsWith('settingColor') && $('#settingTheme').value!=='custom')target=$('#settingTheme');
        if(field.id==='settingSaveDir' && $('#settingSaveMode').value!=='custom')target=$('#settingSaveMode');
        if(field.id==='settingProfileAvatar' && field.disabled)target=$('#chooseProfilePhoto');
        target.focus({preventScroll:true});
        target.scrollIntoView({block:'center'});
      };
      list.append(button);
    }
    const n=list.childElementCount;
    $('#settingsCount').textContent=n?(n===1?'1 risultato':n+' risultati'):'Nessuna impostazione trovata. Prova con un’altra parola.';
  },
  searchKey(event){
    if(event.isComposing)return;
    if(event.key==='Escape'&&event.target.value){
      event.preventDefault();
      event.target.value='';
      this.find('');
    }else if(['ArrowDown','Enter'].includes(event.key)){
      event.preventDefault();
      const first=$('#settingsMatches').firstElementChild;
      if(event.key==='Enter')first?.click();
      else first?.focus();
    }
  },
  selectCategory(category) {
    $('#settingsFind').value='';
    this.find('');
    if(category==='personal') category='profile';
    const target = category === 'prompts' ? 'personas' : category;
    $('#settingsCategory').value = target;
    document.querySelectorAll('#settingsModal .tab').forEach(button => {
      const active = button.dataset.tab === target;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
    document.querySelectorAll('#settingsModal .tab-panel').forEach(panel => {
      panel.classList.toggle('active', panel.dataset.panel === target);
    });
    if (target === 'personas') {
      if (category === 'prompts') $('#settingsPrompts').open = true;
      else $('#settingsPersonas').open = true;
    }
    $("#settingsSave").hidden = target === "web";
    $("#settingsWebSave").hidden = target !== "web";
    $("#settingsWebSave").disabled = !$("#webSettingsHost").children.length;
    if (target === 'web' && !$('#webSettingsHost').children.length) WebUI.settings(false, true);
    document.querySelector('.settings-content').scrollTop = 0;
  },

  previewAppearance() {
    const saved = App.state.settings;
    const field = id => document.getElementById(id).value;
    App.state.settings = {...saved, color_accent: field('settingColorAccent'),
      color_bg: field('settingColorBg'), color_text: field('settingColorText')};
    try {
      UI.setTheme(field('settingTheme'), false);
      UI.setFontFamily(field('settingFontFamily'), false);
      UI.setFontSize(field('settingFontSize'), false);
      UI.setColumnWidth(field('settingColumn'), false);

    } finally {
      App.state.settings = saved;
    }
  },

  restoreAppearance() {
    const saved = App.state.settings;
    UI.setTheme(saved.theme, false);
    UI.setFontFamily(saved.font_family || '', false);
    UI.setFontSize(saved.font_size, false);
    UI.setColumnWidth(saved.column_width, false);

  },

  async loadProviders(selected='') {
    try {
      this.providerInfo=await Net.get('/api/providers');
      const kinds=Object.keys(this.providerInfo.presets);
      this.fillSelect($('#providerKind'),kinds,'lmstudio',v=>({deepseek:'DeepSeek',openai:'OpenAI',openrouter:'OpenRouter',lmstudio:'LM Studio',compatible:'Altro compatibile'})[v]||v);
      const ids=(App.state.settings.provider_profiles||[]).map(p=>p.id);
      this.fillSelect($('#providerList'),['',...ids],ids.includes(selected)?selected:'',x=>x||'Nuovo collegamento');
      this.editProvider();
    } catch(e) { $('#providerStatus').textContent=e.message; }
  },
  providerPreset(){const k=$('#providerKind').value;
    $('#providerCredential').textContent='';$('#providerStatus').textContent='';
    $('#providerKey').value='';$('#providerCatalog').replaceChildren();
    if(!$('#providerList').value){
      let id=k,n=2;
      while((App.state.settings.provider_profiles||[]).some(x=>x.id===id))id=k+n++;
      $('#providerId').value=id;$('#providerModels').value='[]';
    }
    $('#providerAdvanced').open=['compatible','lmstudio','llamacpp'].includes(k);
    $('#providerAccess').hidden=['compatible','lmstudio','llamacpp'].includes(k);
    $('#forgetProvider').hidden=true;
    $('#providerUrl').value=this.providerInfo?.presets[k]||'';$('#providerAuth').checked=!['lmstudio','llamacpp','compatible'].includes(k);$('#providerUsage').checked=k==='openai';$('#providerTokenField').value=k==='openai'?'max_completion_tokens':'max_tokens';},
  editProvider(){
    const id=$('#providerList').value,p=(App.state.settings.provider_profiles||[]).find(x=>x.id===id);
    $('#providerId').value=p?.id||'';$('#providerId').readOnly=!!p;$('#providerKind').disabled=!!p;$('#providerUrl').readOnly=!!p;
    $('#providerKind').value=p?.provider||'lmstudio';this.providerPreset();
    if(p){$('#providerUrl').value=p.url;$('#providerAuth').checked=p.auth;$('#providerUsage').checked=p.usage;$('#providerTokenField').value=p.token_field;}
    $('#providerSampling').checked=!!p?.sampling;$('#providerModels').value=JSON.stringify(p?.models||[],null,2);
    const connection=this.providerInfo?.connections.find(x=>x.id===id);
    const env=connection?.credential_env;
    $('#forgetProvider').hidden=!connection?.session_key;
    if(p)$('#providerAccess').hidden=!p.auth;
    $('#providerAuth').onchange=()=>{$('#providerAccess').hidden=!$('#providerAuth').checked;$('#providerKey').value='';};
    $('#providerCredential').textContent=connection?.session_key?'Chiave temporanea attiva.':env && p.auth?'Alternativa permanente tramite variabile '+env:'';
    $('#providerStatus').textContent='';
  },
  readProvider(){return {id:$('#providerId').value.trim(),provider:$('#providerKind').value,url:$('#providerUrl').value.trim(),auth:$('#providerAuth').checked,sampling:$('#providerSampling').checked,usage:$('#providerUsage').checked,token_field:$('#providerTokenField').value,models:JSON.parse($('#providerModels').value)};},
  async updateProviders(profiles,id){
    if(App.state.streaming)throw Error('Attendi la fine della risposta.');
    const r=await Net.put('/api/config',{provider_profiles:profiles});
    Object.assign(App.state,{settings:r.config,models:r.models,modelsError:r.models_error});Workspace.clearCapabilities();
    this.fillSelect($('#settingModel'),['',...r.models],$('#settingModel').value,m=>m?Workspace.providerLabel(m):'Nessuno');UI.renderModelSelect();await this.loadProviders(id);Toast.show('Collegamenti salvati','success');
  },
  async forgetProviderKey(){
    const p=App.state.settings.provider_profiles.find(x=>x.id===$('#providerList').value);
    try{await Net.post('/api/providers/key',{id:p.id,url:p.url,provider:p.provider,key:''});await this.loadProviders(p.id);}
    catch(e){$('#providerStatus').textContent=e.message;}
  },
  async saveProvider(){try{const key=$('#providerKey').value.trim(),p=this.readProvider(),old=$('#providerList').value,profiles=App.state.settings.provider_profiles||[];if(!old&&profiles.some(x=>x.id===p.id))throw Error('ID già esistente.');await this.updateProviders([...profiles.filter(x=>x.id!==old),p],p.id);
    if(key && p.auth){
      await Net.post('/api/providers/key',{id:p.id,url:p.url.replace(/\/+$/,''),provider:p.provider,key});
      await this.loadProviders(p.id);
      $('#providerStatus').textContent='Chiave in memoria. Ora verifica la connessione.';
    }}catch(e){$('#providerStatus').textContent=e.message;}},
  async removeProvider(){const id=$('#providerList').value;if(!id)return;if(!await Dialog.confirm('Rimuovi collegamento','Le chat e i riferimenti al modello restano salvati, ma non potranno generare finché il collegamento non sarà ripristinato.','Rimuovi',true))return;try{await this.updateProviders(App.state.settings.provider_profiles.filter(x=>x.id!==id),'');}catch(e){$('#providerStatus').textContent=e.message;}},
  async discoverProvider(){try{const id=$('#providerList').value;if(!id||$('#providerKey').value)throw Error('Salva prima il collegamento e la chiave.');const p=App.state.settings.provider_profiles.find(x=>x.id===id);if(!await Dialog.confirm('Prova collegamento','Richiedere solo il catalogo a '+p.url+'? Nessuna cronologia sarà inviata.','Prova'))return;const r=await Net.post('/api/providers/catalog',{id});const current=JSON.parse($('#providerModels').value),seen=new Set(current.map(m=>typeof m==='string'?m:m.id));if($('#providerList').value!==id)return;
    const catalog=$('#providerCatalog');catalog.replaceChildren();
    for(const name of r.models){
      const row=document.createElement('label'),check=document.createElement('input');
      check.type='checkbox';check.checked=seen.has(name);
      check.onchange=()=>{
        const list=JSON.parse($('#providerModels').value);
        const next=list.filter(m=>(typeof m==='string'?m:m.id)!==name);
        if(check.checked)next.push(current.find(m=>(typeof m==='string'?m:m.id)===name)||name);
        $('#providerModels').value=JSON.stringify(next,null,2);
      };
      row.append(check,' '+name);catalog.append(row);
    }
    $('#providerStatus').textContent=r.models.length+' modelli trovati. Seleziona quelli da usare e salva il collegamento.';}catch(e){$('#providerStatus').textContent=e.message;}},

  // Mostra la cartella solo per «Un'altra cartella» e spiega cosa succede nei tre casi
  showSaveDir() {
    const mode = $('#settingSaveMode').value;
    $('#saveDirRow').style.display = mode === 'custom' ? 'flex' : 'none';
    $('#saveDirHint').textContent = {
      download: `I file vanno in ${App.state.downloads || 'Download'}, senza chiedere nulla.`,
      custom: 'Se la cartella non esiste viene creata.',
      ask: 'Il browser scarica il file e te lo fa salvare dove vuoi.'}[mode];
  },

  showMax(v) { $('#maxTokValue').textContent = Number(v) === 0 ? 'automatico / nessun limite in modalità classica' : v; },

  async save() {
    if (App.state.streaming) return Toast.show('Attendi la fine della risposta.', 'warn');
    if(this.ctxPending){Toast.show('Verifica del limite del modello in corso.','warn');return;}
    if($('#settingCtx').selectedOptions[0]?.disabled){Toast.show('Il contesto selezionato supera il limite dichiarato dal modello.','warn');return;}
    const num = id => $(id).value;
    const values = {
      ollama_url: num('#settingOllamaUrl'), keep_alive:num('#settingKeepAlive'), default_model: num('#settingModel'),
      num_ctx: num('#settingCtx'), temporary_ram_mib: num('#settingTemporaryRam'), think: num('#settingThink'),
      system_prompt: $('#settingSystemPrompt').value,
      temperature: num('#settingTemp'), top_p: num('#settingTopP'),
      repeat_penalty: num('#settingRepeat'), max_tokens: num('#settingMaxTokens'),
      theme: num('#settingTheme'), font_size: num('#settingFontSize'),
      color_accent: num('#settingColorAccent'), color_bg: num('#settingColorBg'), color_text: num('#settingColorText'),
      font_family: num('#settingFontFamily'),
      line_numbers: $('#settingLineNumbers').checked,
      send_key: num('#settingSendKey'), compact: $('#settingCompact').checked, column_width: num('#settingColumn'),
      save_mode: num('#settingSaveMode'), save_dir: num('#settingSaveDir'),
      smart_context:$("#settingSmartContext").checked, memory_enabled:$("#settingMemoryEnabled").checked, external_memory:$("#settingExternalMemory").checked, memory_suggestions:$("#settingMemorySuggestions").checked, attachment_mode:$("#settingAttachmentMode").value,
      ...Workspace.settingsValues()
    };
    try {
      if(values.ollama_url!==App.state.settings.ollama_url && values.ollama_url.startsWith('https://') &&
         !await Dialog.confirm('Collegamento Ollama', 'Contattare '+values.ollama_url+' per i modelli disponibili?', 'Collega'))return;
      const r = await Net.put('/api/config', values);
      const st = App.state;
      st.settings = r.config; st.models = r.models; st.modelsError = r.models_error; Workspace.clearCapabilities();
      if (r.models_error) st.notice = {type: 'err', text: r.models_error.message};
      else if (st.notice && st.notice.type === 'err') st.notice = null;
    } catch (e) { Toast.show(e.message, 'error', 5000); return; }
    UI.setTheme(App.state.settings.theme, false);
    UI.setFontSize(App.state.settings.font_size, false);
    UI.setFontFamily(App.state.settings.font_family || '', false);

    UI.applyLayout(); UI.updateKeyHints();
    UI.renderModelSelect(); UI.renderMessages(); UI.updateContext();
    try { App.state.memory = await Net.get("/api/memory"); await Notes.refreshContext(); } catch(e) {}
    Modals.close('settingsModal');
    Toast.show('Impostazioni salvate', 'success');
    Models.refresh(true);
  },

  async cleanIndex() {
    if(!await Dialog.confirm('Pulisci indice','Ricostruisce gli indici e compatta il database. Può richiedere tempo e spazio libero. Le vecchie copie restano invariate.','Pulisci'))return;
    try{await Net.post('/api/index/clean',{confirm:true});Toast.show('Pulizia completata','info');}
    catch(e){Toast.show(e.message,'error');}
  },
  async exportAll() {
    if(!await Dialog.confirm('Esporta dati personali','Il JSON include chat permanenti, memoria, proposte, persone, progetti, prompt, revisioni e allegati anche esclusi. Conservalo in privato. Per il ripristino usa lo ZIP.','Esporta'))return;
    try {
      await RagUI.saveBlob('/api/export/file','ia-locale-backup.json');
      Toast.show('Download avviato', 'info');
    } catch (e) { Toast.show(e.message, 'error'); }
  },

  // Impostazioni e persone in un file (senza chat né note di memoria)
  async exportSettings() {
    if (!await Dialog.confirm('Esporta le impostazioni',
        'Il file contiene le tue impostazioni, le persone con le loro istruzioni e, se l’hai scelta, la cartella dei file. ' +
        'Non contiene chat né note di memoria. Se lo condividi (per esempio su GitHub) controllalo prima.', 'Esporta')) return;
    try {
      const f = await Net.get('/api/settings/export');
      if (await Utils.saveFile(f.filename, f.content, f.mime)) Toast.show('Download delle impostazioni avviato', 'info');
    } catch (e) { Toast.show(e.message, 'error'); }
  },

  importSettings() { $('#settingsFile').click(); },

  // Legge il file, mostra cosa cambierebbe e solo dopo la conferma lo applica (tutto o niente)
  async onSettingsFile(file) {
    $('#settingsFile').value = '';
    if (!file) return;
    if (App.state.streaming) return Toast.show('Attendi la fine della risposta.', 'warn');
    if (file.size > 1000000) { Toast.show('Il file è troppo grande per essere un file di impostazioni.', 'error', 5000); return; }
    try {
      const text = await Utils.readFile(file);
      const plan = (await Net.post('/api/settings/import', {content: text})).plan;
      if (plan.empty) {
        Toast.show('Nel file non c’è niente di diverso dalle tue impostazioni attuali.' +
                   (plan.blocked && plan.blocked.length ? ' Preferenze locali escluse dall’importazione.' : '') +
                   (plan.ignored.length ? ` (${plan.ignored.length} voci sconosciute ignorate)` : ''), 'info', 6000);
        return;
      }
      if (!await Dialog.confirm('Importare le impostazioni?', Utils.planSummary(plan), 'Importa')) return;
      if (App.state.streaming) return Toast.show('Attendi la fine della risposta.', 'warn');
      const r = await Net.post('/api/settings/import', {content: text, apply: true});
      const st = App.state;
      st.settings = r.config; st.personas = r.personas; st.models = r.models; st.modelsError = r.models_error; Workspace.clearCapabilities();
      UI.setTheme(st.settings.theme, false); UI.setFontSize(st.settings.font_size, false);
      UI.setFontFamily(st.settings.font_family || '', false);
      UI.applyLayout(); UI.updateKeyHints(); UI.renderModelSelect(); UI.renderPersonaSelect();
      UI.renderMessages(); UI.updateContext();
      try { st.memory=await Net.get("/api/memory");await Notes.refreshContext(); } catch(e) {}
      if ($('#settingsModal').classList.contains('show')) this.open('data');
      Toast.show('Impostazioni importate', 'success');
      Models.refresh(true);
    } catch (e) { Toast.show(e.message, 'error', 6000); }
  }
};

const Personas = {
  editing: null,                       // id della persona aperta; null = nuova
  render() {
    $('#personaList').innerHTML = App.state.personas.map(p =>
      `<button class="persona-chip ${p.id === this.editing ? 'active' : ''}" onclick="Personas.select(${p.id})">${Utils.esc(p.name)}</button>`
    ).join('') + `<button class="persona-chip new ${this.editing === null ? 'active' : ''}" onclick="Personas.new()">＋ Nuova</button>`;
  },
  select(id) {
    const p = App.state.personas.find(x => x.id === id);
    if (!p) return;
    this.editing = id; $('#personaName').value = p.name; $('#personaPrompt').value = p.prompt;
    $('#personaDelete').style.visibility = 'visible'; this.render();
  },
  new() {
    this.editing = null; $('#personaName').value = ''; $('#personaPrompt').value = '';
    $('#personaDelete').style.visibility = 'hidden'; this.render();
  },
  async save() {
    const body = {name: $('#personaName').value, prompt: $('#personaPrompt').value};
    try {
      const r = this.editing === null ? await Net.post('/api/personas', body)
                                      : await Net.put(`/api/personas/${this.editing}`, body);
      App.state.personas = r.personas; this.editing = r.id;
    } catch (e) { Toast.show(e.message, 'error'); return; }
    this.render(); UI.renderPersonaSelect(); UI.updateContext();
    Toast.show('Persona salvata', 'success');
  },
  async remove() {
    if (this.editing === null) return;
    const p = App.state.personas.find(x => x.id === this.editing);
    if (!await Dialog.confirm('Elimina persona', `Eliminare «${p ? p.name : ''}»? Le chat già fatte non cambiano.`, 'Elimina', true)) return;
    try { App.state.personas = (await Net.del(`/api/personas/${this.editing}`)).personas; }
    catch (e) { Toast.show(e.message, 'error'); return; }
    this.new(); UI.renderPersonaSelect(); UI.updateContext();
    Toast.show('Persona eliminata', 'success');
  }
};

