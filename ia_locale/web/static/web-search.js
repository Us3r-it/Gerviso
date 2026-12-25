'use strict';
/* Web and opt-in orchestration; only the backend contacts external sites. */
const WebUI={
  draft:{}, defaults:{enabled:false,confirmed:false,operation:'search',mode:'adaptive',profile:'',engine:'',period:'',language:'',include:[],exclude:[],preview:false},
  prefs(){
    const cfg=App.state.settings.web_search||{};
    const stored=App.state.current?.web||(!App.currentId?this.draft:{});
    const p={...this.defaults,operation:cfg.operation||'smart',preview:!!cfg.preview,...stored};
    if(p.operation==='auto')Object.assign(p,{operation:'search',enabled:false,confirmed:false});
    const provider=cfg.connections?.find(row=>row.id===(p.engine||cfg.engine));
    if(provider?.engine==='keenable' && p.confirmed && !p.provider_confirmed){
      p.enabled=false;
      p.confirmed=false;
    }
    if(p.engine && !provider){
      p.engine='';
      if(p.operation==='search')p.operation='smart';
      p.enabled=false;
      p.confirmed=false;
    }
    return p;
  },
  reset(){this.draft={};},
  operationLabel(op){return ({smart:'Decide il modello',search:'Ricerca web',url:'Lettura URL',both:'URL + ricerca',tools:'Strumenti Ollama',research:'Deep Research'})[op]||op;},
  render() {
    const button = $('#webToggle');
    if (!button) return;
    const p = this.prefs(), cfg = App.state.settings.web_search || {};
    const engine = (cfg.connections || []).find(c => c.id === (p.engine || cfg.engine));
    const label = this.operationLabel(p.operation);
    const destination = p.operation === 'url' ? 'Siti indicati' : engine?.name ||
      (p.engine ? 'Motore della chat non disponibile' : 'Motore da configurare');
    button.setAttribute('aria-label', 'Web');
    button.title = 'Web ' + (p.enabled ? 'acceso' : 'spento') + ' · ' + label;
    button.setAttribute('aria-pressed', String(p.enabled));
    button.classList.toggle('active', p.enabled);
    $('#webCurrent').textContent = button.title + ' · ' + destination +
      (p.operation === 'url' ? '' : p.engine ? ' (scelto per questa chat)' : ' (predefinito)');
    $('#webIntent').hidden = !p.enabled;
    $('#webIntentText').textContent = label + ' · ' + destination;
  },
  async store(p){
    const c=App.state.current;
    if(App.state.streaming||this.saving)return false;
    this.saving=true;
    try{
      if(c?.id){
        const r=await Net.patch(`/api/conversations/${c.id}`,{web:p});
        c.web=r.conversation.web;
      }else{
        this.draft=p;
        if(c)c.web=p;
      }
      this.render();
      Workspace.renderSession();
      return true;
    }catch(e){Toast.show(e.message,'error');return false;}
    finally{this.saving=false;}
  },
  readyToSend(){
    if(!this.busy&&!this.saving)return true;
    Toast.show('Attendi il salvataggio delle opzioni Web, poi invia di nuovo.','warn');
    return false;
  },
  async toggle(){
    if(App.state.streaming||this.busy||this.saving)return;
    const p=this.prefs(), origin=App.state.current, draft=this.draft;
    const valid=()=>origin===App.state.current&&draft===this.draft&&!App.state.streaming;
    this.busy=true;
    try {
      if(!p.enabled&&!p.confirmed){
        const cfg=App.state.settings.web_search;
        const engine=cfg.connections.find(row=>row.id===(p.engine||cfg.engine));
        if(App.state.settings.web_warning!==false){
          const answer=await Dialog.open({title:'Attiva ricerca web',remember:true,ok:'Attiva',
            text:'Il modello può cercare con '+(engine?.name||'il motore selezionato')+' usando parole della domanda e dell’ultima ricerca. I siti ricevono richieste di lettura. Il modello scelto riceve gli estratti. Le API a pagamento possono addebitare le ricerche.'});
          if(!answer||!valid())return;
          if(answer.remember){
            const r=await Net.put('/api/config',{web_warning:false});
            App.state.settings=r.config;
            if(!valid())return;
          }
        }
        p.confirmed=true;
        p.provider_confirmed=true;
      }
      p.enabled=!p.enabled;
      await this.store(p);
    } catch(e){Toast.show(e.message,'error');}
    finally{this.busy=false;}
  },
  options(sel,rows,value){sel.replaceChildren(...rows.map(([v,t])=>new Option(t,v)));if(value&&!rows.some(r=>r[0]===value))sel.add(new Option(value+' (non disponibile)',value));sel.value=value||'';},
  async open(operation){if(App.state.streaming)return Toast.show('Attendi la fine della risposta.','warn');const origin=document.activeElement;try{const cfg=await Net.get('/api/web/settings');const p=this.prefs();this.options($('#webEngine'),[['','Predefinito'],...cfg.connections.map(c=>[c.id,c.name])],p.engine);for(const k of ['operation','profile','mode','period','language'])$('#web_'+k).value=p[k];$('#webPreview').checked=p.preview;$('#webInclude').value=p.include.join(', ');$('#webExclude').value=p.exclude.join(', ');if(operation)$('#web_operation').value=operation;this.describeOperation();this.origin=App.state.current;this.originDraft=this.draft;if(origin?.isConnected)origin.focus();Modals.open('webOptionsModal');}catch(e){Toast.show(e.message,'error');}},
  describeOperation() {
    const operation = $('#web_operation').value;
    const model = UI.selectedModel(), caps = Workspace.caps.get(model);
    const reason = operation === 'tools' && (!model || model.startsWith('!') || (Array.isArray(caps) && !caps.includes('tools')))
      ? 'Tool calling richiede un modello Ollama che dichiari la capacità tools.'
      : ['tools', 'research'].includes(operation) && !this.prefs().enabled
        ? 'Web è disattivato. Per usare questa modalità, attivalo nel compositore.' : '';
    $('#webCompatibility').textContent = reason;
    $('#webCompatibility').hidden = !reason;
  },
  async saveOptions(){if(this.origin!==App.state.current||this.originDraft!==this.draft)return;const p=this.prefs();for(const k of ['operation','profile','mode','period','language'])p[k]=$('#web_'+k).value;p.engine=$('#webEngine').value;p.preview=$('#webPreview').checked;for(const k of ['Include','Exclude'])p[k.toLowerCase()]=$('#web'+k).value.split(',').map(x=>x.trim()).filter(Boolean);if(await this.store(p))Modals.close('webOptionsModal');},
  async prepare(payload){
    if(!this.readyToSend())return false;
    const prefs=this.prefs(), chat=App.state.current;
    payload.web=prefs;
    if(payload.web_skip||!prefs.enabled)return true;
    const last=chat?.messages.at(-1);
    const repeat=payload.regenerate&&last?.role==='ai'&&last.web?.fresh;
    let query=payload.text||(repeat?last.web.query:'')||
      chat?.messages.slice().reverse().find(m=>m.role==='user')?.content||'';
    const op=prefs.operation;
    const extended=['tools','research'].includes(op);
    if(op!=='smart'&&(prefs.preview||extended||!prefs.confirmed)){
      const cfg=await Net.get('/api/web/settings');
      const engine=cfg.connections.find(c=>c.id===(prefs.engine||cfg.engine));
      const secondary=!prefs.engine&&cfg.connections.find(c=>c.id===cfg.secondary);
      const targets=[op==='url'?'Siti indicati':engine?.name];
      if(secondary&&['smart','research'].includes(op))targets.push(secondary.name);
      if(['smart','both','tools','research'].includes(op)&&/https?:\/\//i.test(query)){
        targets.push('Siti indicati');
      }
      let detail='I siti consultati ricevono richieste di rete.';
      if(op==='tools')detail='Strumenti: Ollama può richiedere una sola operazione su questa domanda.';
      if(op==='research')detail='Deep Research esegue fino a tre ricerche e può aprire gli URL indicati.';
      const value=await Dialog.open({title:extended?'Conferma strumento':'Query web',input:!extended||prefs.preview,value:query,ok:'Continua',
        text:targets.join(' · ')+'\n'+detail+(extended&&!prefs.preview?'':'\nPuoi modificare la ricerca senza cambiare il messaggio.')});
      if(value===null||value===false)return false;
      if(typeof value==='string')query=value;
    }
    if(chat!==App.state.current||App.state.streaming||!this.readyToSend()||!this.prefs().enabled)return false;
    if(extended)payload.web_extended_confirm=op;
    payload.web_query=query;
    return true;
  },
  async configureFromOptions(){
    Modals.close('webOptionsModal');
    if(Modals.top?.id!=='settingsModal')await this.settings();
    this.manage(true);
  },
  mountSettings(embedded) {
    const modal = $('#webSettingsModal .modal');
    const host = $('#webSettingsHost');
    if (embedded) host.append(modal.querySelector('.modal-body'), modal.querySelector('.modal-footer'));
    else if (host.children.length) modal.append(...host.children);
    $('#webSettingsClose').hidden = embedded;
    if (embedded) $('#settingsWebSave').disabled = false;
  },
  async settings(fromMissing=false, embedded=false){
    const origin=document.activeElement;
    try{
      const cfg=await Net.get('/api/web/settings');
      if(embedded&&!$('#settingsModal').classList.contains('show'))return;
      this.mountSettings(embedded);
      this.config=cfg;
      this.drawSettings();
      this.resetEditor();
      $('#webManageEngines').hidden=!fromMissing;
      if(!embedded){
        if(origin?.isConnected)origin.focus();
        Modals.open('webSettingsModal');
      }
    }catch(e){Toast.show(e.message,'error');}
  },
  manage(show=true){
    this.resetEditor();
    $('#webManageEngines').hidden=!show;
    $(show?'#webManageEngines h3':'#webDefault').focus();
  },
  drawEngines(){
    const rows=this.config.connections;
    this.options($('#webDefault'),rows.map(r=>[r.id,r.name]),this.config.engine);
    $('#webEngineCards').innerHTML=rows.map((r,i)=>{
      const free=['keenable','duckduckgo','wikipedia'].includes(r.engine);
      const state=free?'Integrato':r.configured?'Chiave configurata':'Richiede chiave API';
      return '<article class="web-engine-card"><div><strong>'+Utils.esc(r.name)+'</strong><div class="desc">'+state+'</div></div>'+
        '<div class="web-actions">'+(free?'':'<button class="btn btn-secondary" onclick="WebUI.editEngine('+i+')">Configura</button>')+
        '<button class="btn btn-secondary" onclick="WebUI.selectEngine('+i+')">Seleziona</button></div></article>';
    }).join('');
  },
  selectEngine(i){
    $('#webDefault').value=this.config.connections[i].id;
    this.describeEngine();
    this.manage(false);
  },
  describeEngine(){
    const row=this.config.connections.find(r=>r.id===$('#webDefault').value);
    const backup=$('#webSecondary');
    const alternatives=this.config.connections.filter(r=>r.id!==row?.id&&r.configured);
    const saved=backup.options.length?backup.value:this.config.secondary;
    this.options(backup,[['','Disattivato'],...alternatives.map(r=>[r.id,r.name])],
      saved===row?.id?'':saved);
    const list=$('#webBackups');
    const chosen=list.childElementCount?this.backupIds():[...(this.config.backups||[])];
    const order=['keenable','brave','tavily','duckduckgo','wikipedia'];
    const rank=r=>order.includes(r.engine)?order.indexOf(r.engine):order.length;
    const draw=()=>{
      list.replaceChildren();
      // A missing session key suspends a saved fallback until it is supplied again.
      const visible=this.config.connections.filter(r=>r.id!==row?.id && (r.configured||chosen.includes(r.id)));
      const position=r=>chosen.includes(r.id)?chosen.indexOf(r.id):chosen.length+rank(r);
      for(const r of visible.sort((a,b)=>position(a)-position(b))){
        if(r.id===backup.value)continue;
        const label=document.createElement('label');
        const input=document.createElement('input');
        input.type='checkbox';
        input.value=r.id;
        input.checked=chosen.includes(r.id);
        label.append(input,' '+r.name+(r.configured?'':' (sospeso, manca la chiave)'));
        list.append(label);
      }
    };
    backup.onchange=()=>{
      chosen.splice(0,chosen.length,...this.backupIds());
      draw();
    };
    draw();
    this.testView=(this.testView||0)+1;
    $('#webTestButton').disabled=!row?.configured;
    $('#webTestResult').textContent='';
    $('#webTestTitles').replaceChildren();
    $('#webEngineHint').textContent=row?.engine==='keenable'?'Ricerca sul Web senza chiave. Il servizio gratuito ha limiti di utilizzo.':
      row?.engine==='duckduckgo'?'DuckDuckGo può richiedere un CAPTCHA. Se succede, scegli Keenable.':
      row?.engine==='wikipedia'?'Solo voci enciclopediche, senza chiave API.':
      row?.configured?'Chiave configurata. Il servizio può addebitare le ricerche.':'Apri Gestisci motori per inserire la chiave API.';
  },
  resetEditor(){
    this.editRow=null;
    $('#webKey').value='';
    $('#webEditor').hidden=true;
    $('#webEditorStatus').textContent='';
  },
  editEngine(i){
    this.resetEditor();
    const row=this.config.connections[i];
    this.editRow=row;
    $('#webEditor').hidden=false;
    $('#webEditorTitle').textContent=row.name;
    $('#webCredential').textContent='L’app dimentica la chiave alla chiusura del server. Per renderla permanente puoi impostare LOCAL_AI_SEARCH_'+row.id.toUpperCase().replace(/-/g,'_')+'_KEY sul computer.';
    $('#webForget').hidden=!row.session_key;
    $('#webKey').focus();
  },
  async key(forget=false){
    const row=this.editRow;
    const key=forget?'':$('#webKey').value.trim();
    if(!key&&!forget){$('#webEditorStatus').textContent='Inserisci la chiave.';return;}
    try{
      const cfg=await Net.post('/api/web/key',{id:row.id,engine:row.engine,key});
      if(this.editRow!==row)return;
      const selected=$('#webDefault').value;
      this.config=cfg;
      this.drawEngines();
      $('#webDefault').value=forget?selected:row.id;
      this.describeEngine();
      this.manage(false);
      Toast.show(forget?'Chiave rimossa':'Chiave attiva. Salva per usare questo motore come predefinito.','success');
    }catch(e){$('#webEditorStatus').textContent=e.message;}
  },
  async persistConfig(c){
    const result=await Net.put('/api/config',{web_search:c,web_warning:$('#webWarning').checked});
    App.state.settings=result.config;
    this.config=await Net.get('/api/web/settings');
    this.drawSettings();
  },
  drawSettings(){
    const c=this.config;
    this.render();
    $('#webLanguage').value=c.language;
    $('#webRegion').value=c.region;
    $('#webWarning').checked=App.state.settings.web_warning!==false;
    $('#webDefaultOperation').value=c.operation||'search';
    $('#webDefaultPreview').checked=!!c.preview;
    this.drawEngines();
    $('#webSecondary').replaceChildren();
    $('#webBackups').replaceChildren();
    this.describeEngine();
    $('#webDefaultProfile').value=c.profile;
    const labels={results:'Risultati',pages:'Pagine',percent:'Spazio %'};
    $('#webProfiles').innerHTML=Object.entries(c.profiles).map(([name,profile])=>{
      const fields=Object.entries(labels).map(([key,label])=>
        `<label>${label}<input class="form-input" id="webP_${name}_${key}" type="number" min="1" value="${profile[key]}"></label>`);
      return `<div class="web-profile"><strong>${Utils.esc(name)}</strong>${fields.join('')}</div>`;
    }).join('');
    $('#webLimits').innerHTML=Object.entries(this.limits).map(([key,label])=>
      `<label>${label}<input type="number" class="form-input" id="webL_${key}" value="${c[key]}"></label>`).join('');
    $('#webCache').checked=c.cache;
    $('#webExport').checked=c.export_extracts;
    $('#webSettingsStatus').textContent='';
  },
  limits:{
    workers:'Download simultanei',connect_timeout:'Connessione (s)',page_timeout:'Pagina (s)',
    total_timeout:'Ricerca (s)',html_mib:'Testo (MiB)',pdf_mib:'PDF (MiB)',
    cache_mib:'Cache (MiB)',cache_minutes:'Durata cache (min)'
  },
  resetProfiles(){
    for(const [name,values] of Object.entries({rapida:[5,2,15],standard:[10,5,25],estesa:[20,10,35]})){
      ['results','pages','percent'].forEach((key,i)=>$('#webP_'+name+'_'+key).value=values[i]);
    }
  },
  backupIds(){return Array.from($('#webBackups').querySelectorAll('input:checked'),el=>el.value);},
  readSettings(){
    const c={
      ...this.config,backups:this.backupIds(),secondary:$('#webSecondary').value,language:$('#webLanguage').value,
      region:$('#webRegion').value,operation:$('#webDefaultOperation').value,
      preview:$('#webDefaultPreview').checked,engine:$('#webDefault').value,
      profile:$('#webDefaultProfile').value,cache:$('#webCache').checked,
      export_extracts:$('#webExport').checked,profiles:{}
    };
    for(const name of Object.keys(this.config.profiles)){
      c.profiles[name]=Object.fromEntries(['results','pages','percent'].map(key=>
        [key,Number($('#webP_'+name+'_'+key).value)]));
    }
    for(const key of Object.keys(this.limits))c[key]=Number($('#webL_'+key).value);
    return c;
  },
  async saveSettings(){
    if(App.state.streaming)return Toast.show('Attendi la fine della risposta.','warn');
    try{
      const selected=this.config.connections.find(row=>row.id===$('#webDefault').value);
      if(!selected?.configured){
        this.manage(true);
        if(selected)this.editEngine(this.config.connections.indexOf(selected));
        return;
      }
      await this.persistConfig(this.readSettings());
      $('#webSettingsStatus').textContent='Salvato. Nessuna connessione eseguita.';
      Toast.show('Impostazioni Web salvate','success');
    }catch(e){$('#webSettingsStatus').textContent=e.message;Toast.show(e.message,'error');}
  },
  async test(id=$('#webDefault').value){
    const c=this.config.connections.find(x=>x.id===id);
    const status=$('#webTestResult');
    if(!c){status.textContent='Seleziona prima un motore.';return;}
    const target=c.name;
    if(this.testing)return;
    const view=this.testView;
    const query=await Dialog.open({title:'Prova una ricerca',input:true,value:'Galileo Galilei',ok:'Cerca',
      text:'Quali parole vuoi cercare con '+target+'? La prova usa le preferenze salvate e apre le pagine per mostrarti i passaggi disponibili.'+
        (!['keenable','duckduckgo','wikipedia'].includes(c.engine)?' Il servizio può addebitare la richiesta.':'')});
    if(query===null || view!==this.testView)return;
    if(!query.trim()){$('#webTestTitles').replaceChildren();status.textContent='Scrivi le parole da cercare.';return;}
    this.testing=true;
    const list=$('#webTestTitles');
    list.replaceChildren();
    const show=text=>{
      status.textContent=text;
      if(status.getBoundingClientRect().top<0 || status.getBoundingClientRect().bottom>innerHeight)Toast.show(text,'info');
    };
    try{
      show('Ricerca in corso…');
      const r=await Net.post('/api/web/test',{engine:id,confirm:true,query});
      if(view!==this.testView)return;
      show(c.name+' · «'+r.query+'» · '+r.results+' risultati · '+r.sources.length+' fonti utilizzabili · '+(r.elapsed_ms/1000).toFixed(1)+' s. '+r.reason);
      list.replaceChildren(...r.sources.slice(0,3).map(source=>{
        const item=document.createElement('li');
        const title=document.createElement('strong');
        title.textContent=source.title;
        const excerpt=document.createElement('p');
        const meta=document.createElement('small');
        meta.textContent=new URL(source.url).hostname+' · '+(source.kind==='page'?'Pagina letta':'Solo descrizione');
        excerpt.textContent=source.excerpt.length>220?source.excerpt.slice(0,217).trimEnd()+'…':source.excerpt;
        item.append(title,meta,excerpt);
        return item;
      }));
    }catch(e){if(view===this.testView)show('Ricerca non riuscita. '+e.message);}
    finally{this.testing=false;}
  },
  async clear(){try{await Net.post('/api/web/cache/clear');$('#webSettingsStatus').textContent='Cache cancellata; fonti salvate invariate.';}catch(e){$('#webSettingsStatus').textContent=e.message;}},
  message(m){
    const r=m.web;
    if(!r)return '';
    if(!r.sources.length)return '<p class="desc">Il modello ha risposto senza cercare online.</p>';
    const label=r.sources.length===1?'1 fonte':r.sources.length+' fonti';
    const note=r.invalid_refs?.length?'Alcuni riferimenti non corrispondono alle fonti.':
      Array.isArray(r.cited)&&!r.cited.length?'Nessuna fonte citata nella risposta.':'';
    return '<div class="web-links"><button class="btn btn-secondary" onclick="WebUI.sources('+m.id+')">'+
      label+(r.fresh?' web':r.sources.length===1?' precedente':' precedenti')+'  ›</button><span class="desc">'+note+'</span></div>';
  },
  sources(mid,id){
    const m=App.state.current?.messages.find(item=>item.id===mid);
    if(!m?.web)return;
    const r=m.web, esc=Utils.esc, cited=r.cited||[];
    const panel=$('#webSourcesBody');
    panel.innerHTML=`<div class="web-message"><div class="web-report-meta"><span class="web-tag">${esc(this.operationLabel(r.operation||r.prefs?.operation||'search'))}</span> <span class="web-tag">${esc(r.profile)}</span></div>${r.tool?`<div class="desc">${r.tool==='none'?'Il modello non ha richiesto strumenti.':('Strumento richiesto: '+esc(r.tool)+' · '+esc(this.operationLabel(r.tool_operation)))}</div>`:''}${r.steps?.length?`<details><summary>Passaggi Deep Research · ${r.steps.length}</summary>${r.steps.map((step,i)=>`<div class="desc">${i+1}. ${esc(step.status)} ${esc(step.engine||'')} · ${esc(step.query)}${step.search_query&&step.search_query!==step.query?' · Query al motore: '+esc(step.search_query):''}${step.error?' · '+esc(step.error):''}</div>`).join('')}</details>`:''}${r.search_error?`<p class="web-warning">Ricerca parziale: ${esc(r.search_error)}</p>`:''}<div class="desc">${esc(r.engine)} · ${esc(r.profile)} · ${esc(r.mode||'')} · ${r.found} risultati, ${r.requested} acquisizioni, ~${r.tokens} token · ${r.elapsed_ms/1000} s${r.search_ms!=null?` · ricerca ${r.search_ms/1000} s · acquisizione ${r.acquisition_ms/1000} s`:""}</div><details><summary>Query e filtri</summary><div class="desc">Destinatario: ${esc(r.destination||r.engine)}</div><pre>${esc(r.query)}</pre>${r.search_query&&r.search_query!==r.query?`<div class="desc">Query al motore</div><pre>${esc(r.search_query)}</pre>`:""}<div>${esc((r.filters||[]).join(' · '))}</div></details>${r.sources.map(s=>`<details class="web-source" id="web-${m.id}-${esc(s.id)}"><summary><span class="web-ref-label">[${esc(s.id)}]</span> <strong>${esc(s.title)}</strong><span class="web-source-meta">${s.kind==='snippet'?'Descrizione del motore':s.kind==='description'?'Descrizione pubblicata dalla pagina':'Testo della pagina'}${s.previous?' · pregressa':''}${s.partial?' · parziale':''}${cited.includes(s.id)?' · citata':''}</span></summary><div class="desc">${esc(s.url)}${s.url.startsWith('http:')?' · HTTP non cifrato':''}</div><div class="desc">Consultata: ${esc(s.consulted)}${s.published?' · Pubblicata: '+esc(s.published):''}${s.modified?' · Modificata: '+esc(s.modified):''}${s.cached?' · cache':''}</div><a class="btn btn-secondary" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Apri URL</a><button class="btn btn-secondary" onclick="WebUI.copyUrl(${m.id},'${esc(s.id)}')">Copia URL</button><button class="btn btn-secondary" onclick="WebUI.excerpt(${m.id},'${esc(s.id)}',this)">Mostra estratto</button><pre hidden></pre></details>`).join('')}<details><summary>Esiti acquisizioni</summary>${(r.results||[]).map(s=>`<div class="desc">${esc(s.url)} · ${esc(s.kind)} ${esc(s.error||'')}</div>`).join('')}</details></div>`;
    Modals.open('webSourcesModal');
    panel.scrollTop=0;
    if(id){
      const source=document.getElementById('web-'+mid+'-'+id);
      if(!source)return;
      source.open=true;
      source.scrollIntoView({block:'nearest'});
      this.excerpt(mid,id,source.querySelector('button:last-of-type'));
    }
  },
  async excerpt(mid,id,btn){const pre=btn.nextElementSibling;if(!pre.hidden){pre.hidden=true;btn.textContent='Mostra estratto';return;}try{const cid=App.currentId;const data=await Net.get(`/api/conversations/${cid}/messages/${mid}/web-sources/${Number(id.slice(1))}`);if(App.currentId!==cid||!btn.isConnected)return;pre.textContent=data.excerpt;pre.hidden=false;btn.textContent='Nascondi estratto';}catch(e){Toast.show(e.message,'error');}},
  decorate(root, messages){
    const chat=App.state.current;
    if(!chat)return;
    const citation=/\[(W\d+(?:\s*,\s*W\d+)*)\]/g;
    for(const message of messages ?? chat.messages){
      if(!message.web||!Number.isInteger(message.id))continue;
      const body=root.querySelector(`.message[data-id="${message.id}"] .msg-body`);
      if(!body)continue;
      const valid=new Set(message.web.sources.map(source=>source.id));
      const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);
      const nodes=[];
      while(walker.nextNode())nodes.push(walker.currentNode);
      for(const node of nodes){
        if(!node.textContent.includes('[W')||node.parentElement.closest('pre,code,a,button,script,style'))continue;
        const fragment=document.createDocumentFragment();
        let offset=0;
        for(const match of node.textContent.matchAll(citation)){
          fragment.append(node.textContent.slice(offset,match.index));
          const ids=match[1].split(/\s*,\s*/);
          for(const [index,id] of ids.entries()){
            if(index)fragment.append(' ');
            if(!valid.has(id)){
              fragment.append('['+id+']');
              continue;
            }
            const link=document.createElement('a');
            link.textContent='['+id+']';
            link.href='#web-'+message.id+'-'+id;
            link.onclick=event=>{
              event.preventDefault();
              this.sources(message.id,id);
            };
            fragment.append(link);
          }
          offset=match.index+match[0].length;
        }
        if(offset){
          fragment.append(node.textContent.slice(offset));
          node.replaceWith(fragment);
        }
      }
    }
  },
  async copyUrl(mid,id){const s=App.state.current?.messages.find(m=>m.id===mid)?.web?.sources.find(s=>s.id===id);if(s){await Utils.copy(s.url);Toast.show('URL copiato','success');}}
};
