'use strict';
/* Progetti: stesso stile e stessi componenti della chat. */
const Projects = {
  draftId:null, filterId:null, expanded:new Set(), collapsed:false, editing:null, moving:[], deleting:null,
  colors:['#39ac7e','#638bd9','#a084d0','#d9a14d','#d17171','#8d959f','#d48ab9','#50a9b5'],
  icons:['folder','code','book','briefcase','lightbulb','study','flask','palette','globe','cpu','file','terminal'],
  params:[['num_ctx','Dimensione del contesto',512,1048576,1],['temperature','Temperatura',0,2,.1],['top_p','Top P',0,1,.05],['repeat_penalty','Anti-ripetizione',.5,2,.05],['max_tokens','Limite risposta (0 = automatico)',0,32768,1]],
  get(id){return (App.state.projects||[]).find(p=>p.id===id);},
  current(){return this.get(App.state.current?.id?App.state.current.project_id:this.draftId);},
  effective(){return {...App.state.settings,...(this.current()?.parameters||{})};},
  guard(){if(App.state.streaming){Toast.show('Attendi la fine della risposta.','warn');return false;}return true;},
  sidebar(row){
    const s=App.state, active=this.current();
    if(s.chatView==='archive'||s.search||this.filterId){return `<div class="project-filter"><span>${this.filterId?`Progetto: ${Utils.esc(this.get(this.filterId)?.name||'')}`:'Ricerca globale / Archivio'}</span>${this.filterId?'<button class="sb-link" onclick="Projects.search(null)">Tutti</button>':''}</div>`;}
    let html=`<div class="project-heading"><button class="sb-link" aria-expanded="${!this.collapsed}" onclick="Projects.collapsed=!Projects.collapsed;UI.renderChatList()">${svg(this.collapsed?'folder':'down',13)} Progetti</button><button class="icon-btn" title="Nuovo progetto" aria-label="Nuovo progetto" onclick="Projects.edit()">${svg('plus',15)}</button></div>`;
    if(this.collapsed&&!s.selecting)return html;
    for(const p of s.projects||[]){
      const open=this.expanded.has(p.id)||s.selecting, chats=s.chats.filter(c=>c.project_id===p.id);
      html+=`<div class="project-row ${active?.id===p.id?'project-active':''}"><button class="project-expand" aria-label="${open?'Comprimi':'Espandi'} progetto" aria-expanded="${open}" onclick="Projects.toggle(${p.id})">${svg(open?'down':'chevron',13)}</button><button class="project-name" onclick="Projects.open(${p.id})"><span style="color:${p.color}">${svg(p.icon,17)}</span><span>${Utils.esc(p.name)}</span></button><button class="icon-btn" aria-label="Configura progetto" title="Configura progetto" onclick="Projects.edit(${p.id})">${svg('dots',15)}</button></div>`;
      if(open)html+=`<div class="project-children"><button class="project-new" onclick="Projects.open(${p.id})">${svg('plus',13)} Nuova chat</button>${chats.map(row).join('')}</div>`;
    }
    return html;
  },
  toggle(id){if(this.expanded.has(id))this.expanded.delete(id);else this.expanded.add(id);UI.renderChatList();},
  async open(id){if(!this.get(id))return;App.state.search='';$('#chatSearch').value='';await Chats.new(id);await Chats.refreshList();},
  async search(id){this.filterId=id;App.state.chatView='all';App.state.search='';$('#chatSearch').value='';await Chats.refreshList();$('#chatSearch').focus();},
  welcome(p){return `<div class="welcome" id="welcome"><div class="welcome-logo project-welcome-icon" style="--project-color:${p.color}">${svg(p.icon,36)}</div><h1>${Utils.esc(p.name)}</h1><p>Spazio di lavoro del progetto</p><div class="project-welcome-actions"><button class="btn btn-secondary" onclick="Projects.edit(${p.id})">${svg('edit')} Configura</button><button class="btn btn-secondary" onclick="Projects.notes(${p.id})">${svg('brain')} Memoria</button><button class="btn btn-secondary" onclick="RagUI.open(${p.id})">${svg('file')} Documenti</button><button class="btn btn-secondary" onclick="Projects.search(${p.id})">${svg('search')} Cerca</button></div><small class="desc">${this.modeLabel(p.memory_mode)}</small></div>`;},
  modeLabel(mode){return {isolated:'Memoria del progetto isolata',combined:'Memoria globale e del progetto',disabled:'Memoria disattivata'}[mode]||'';},
  updateScope(){const el=$('#projectScope');if(!el)return;const p=this.current();el.hidden=!p;if(p){el.textContent=p.name;el.title='Configura il progetto '+p.name;el.onclick=()=>this.edit(p.id);}},
  edit(id=null){if(!this.guard())return;const p=this.get(id)||{};this.editing=id;this.color=p.color||this.colors[0];this.icon=p.icon||'folder';$('#projectTitle').textContent=id?'Configura progetto':'Nuovo progetto';$('#projectName').value=p.name||'';$('#projectInstructions').value=p.instructions||'';$('#projectMemory').value=p.memory_mode||'isolated';$('#projectRag').checked=p.rag_enabled!==false;
    const models=[...new Set([...(p.model?[p.model]:[]),...App.state.models])];$('#projectModel').innerHTML='<option value="">Eredita dalle impostazioni generali</option>'+models.map(m=>`<option value="${Utils.esc(m)}">${Utils.esc(Workspace.providerLabel(m))}${App.state.models.includes(m)?'':' (non installato)'}</option>`).join('');$('#projectModel').value=p.model||'';$('#projectApplyModel').checked=false;$('#projectApplyModelRow').hidden=!id;
    $('#projectParameters').innerHTML=this.params.map(([key,label,min,max,step])=>`<div class="project-param"><label for="project-${key}">${label}</label><input class="form-input" id="project-${key}" type="number" min="${min}" max="${max}" step="${step}" placeholder="${App.state.settings[key]}" value="${p.parameters?.[key]??''}"></div>`).join('');$('#project-think').value=p.parameters?.think||'';
    const hint=document.createElement('small');hint.className='desc';hint.id='projectCtxHint';$('#project-num_ctx').after(hint);$('#projectModel').onchange=()=>this.updateContextLimit();this.updateContextLimit();
    this.choices();const docs=$('#projectDocuments');docs.hidden=!id;docs.onclick=()=>{Modals.close('projectModal');RagUI.open(id);};const remove=$('#projectRemove');remove.hidden=!id;remove.onclick=()=>{Modals.close('projectModal');this.remove(id);};
    Modals.open('projectModal');$('#projectName').focus();
  },
  async updateContextLimit(){
    const model=$('#projectModel').value||App.state.settings.default_model, field=$('#project-num_ctx'), hint=$('#projectCtxHint'), seq=this.ctxSeq=(this.ctxSeq||0)+1;
    await Workspace.getCapabilities(model);
    if(seq!==this.ctxSeq||field!==$('#project-num_ctx')||model!==($('#projectModel').value||App.state.settings.default_model))return;
    const cap=Workspace.contextLimits?.get(model), configured=Number(field.value||App.state.settings.num_ctx);
    // An inherited value remains empty. Only the explicit parameter may be reduced on save.
    let adjusted=false;
    field.max=cap!=null&&cap>=512?Math.min(1048576,cap):1048576;
    if(cap>=512&&field.value!==''&&configured>cap){field.value=String(cap);adjusted=true;}
    hint.textContent=cap==null?'Limite del modello non verificato.':cap<512?'Modello incompatibile con il minimo di 512 token.':`Limite dichiarato: ${Utils.fmt(cap)} token. ${adjusted?'Valore ridotto.':field.value===''&&configured>cap?'Ereditarietà conservata; contesto effettivo ridotto.':''}`;
  },
  choices(){ $('#projectColors').innerHTML=this.colors.map(c=>`<button type="button" class="project-swatch" aria-label="Colore ${c}" aria-pressed="${c===this.color}" style="background:${c}" onclick="Projects.color='${c}';Projects.choices()">${c===this.color?svg('check'):''}</button>`).join('');$('#projectIcons').innerHTML=this.icons.map(i=>`<button type="button" class="project-icon-choice" aria-label="Icona ${i}" aria-pressed="${i===this.icon}" onclick="Projects.icon='${i}';Projects.choices()">${svg(i,18)}</button>`).join('');},
  async save(){if(!this.guard()||this.busy)return;this.busy=true;await this.updateContextLimit();this.busy=false;const cap=Workspace.contextLimits?.get($('#projectModel').value||App.state.settings.default_model);if(cap!=null&&cap<512){Toast.show('Il modello non supporta il minimo di 512 token.','warn');return;}const params={};for(const [k] of this.params){const v=$(`#project-${k}`).value;if(v!=='')params[k]=Number(v);}const think=$('#project-think').value;if(think)params.think=think;
    const body={name:$('#projectName').value,color:this.color,icon:this.icon,instructions:$('#projectInstructions').value,model:$('#projectModel').value,parameters:params,memory_mode:$('#projectMemory').value,rag_enabled:$('#projectRag').checked};this.busy=true;try{const r=this.editing?await Net.put(`/api/projects/${this.editing}`,{...body,apply_model:$('#projectApplyModel').checked}):await Net.post('/api/projects',body);App.state.projects=r.projects;if(r.applied_model&&App.state.current?.project_id===r.project.id)App.state.current.model=r.applied_model;Modals.close('projectModal');if(!this.editing)await this.open(r.project.id);else {UI.updateTopbar();UI.renderModelSelect();await Notes.refreshContext();UI.renderMessages();UI.updateTopbar();await Chats.refreshList();}Toast.show('Progetto salvato','success');}catch(e){Toast.show(e.message,'error');}finally{this.busy=false;}
  },
  async notes(id){Modals.openSettings('memory');await Notes.selectScope(String(id));},
  move(ids){if(!this.guard())return;if(!ids.length)return Toast.show('Seleziona almeno una chat.','warn');if(ids.some(id=>Chats.flags(id)?.temporary))return Toast.show('Salva prima le chat temporanee.','warn');this.moving=ids;$('#projectDestination').innerHTML='<option value="">Chat generali (nessun progetto)</option>'+(App.state.projects||[]).map(p=>`<option value="${p.id}">${Utils.esc(p.name)}</option>`).join('');Modals.open('projectMoveModal');},
  async applyMove(){if(!this.guard()||this.busy)return;this.busy=true;try{const pid=Number($('#projectDestination').value)||null;await Net.post('/api/projects/move',{ids:this.moving,project_id:pid});for(const id of this.moving){
      const draft=Chats.drafts.get(id);
      if(draft)draft.project=pid;
    }
    Modals.close('projectMoveModal');if(pid)this.expanded.add(pid);if(this.moving.includes(App.currentId))await Chats.load(App.currentId);Chats.endSelect();await Chats.refreshList();Toast.show('Conversazioni spostate','success');}catch(e){Toast.show(e.message,'error');}finally{this.busy=false;}},
  async remove(id){if(!this.guard())return;try{const r=await Net.get(`/api/projects/${id}`);this.deleting=r.project;$('#projectDeleteInfo').textContent=`«${r.project.name}»: ${r.chats} conversazioni, ${r.notes} note, ${r.documents??0} documenti.`;document.querySelector('[name=projectDeleteMode][value=keep]').checked=true;$('#projectConfirm').value='';this.deleteMode();Modals.open('projectDeleteModal');}catch(e){Toast.show(e.message,'error');}},
  deleteMode(){const yes=document.querySelector('[name=projectDeleteMode]:checked').value==='delete';$('#projectConfirmGroup').hidden=!yes;$('#projectDeleteButton').disabled=yes&&$('#projectConfirm').value!==this.deleting?.name;},
  async applyDelete(){if(!this.guard()||this.busy||!this.deleting)return;const id=this.deleting.id, del=document.querySelector('[name=projectDeleteMode]:checked').value==='delete';this.busy=true;try{const r=await Net.post(`/api/projects/${id}/delete`,{delete_chats:del,confirmation:$('#projectConfirm').value});App.state.projects=r.projects;Modals.close('projectDeleteModal');if(this.filterId===id)this.filterId=null;Chats.forgetDrafts('new:'+id);
    if(del)for(const [key,draft] of Chats.drafts)if(draft.project===id)Chats.forgetDrafts(key);
    if(this.draftId===id || (del && App.state.current?.project_id===id)){
      Chats.leaveComposer(true);
      this.draftId=null;
      await Chats.new();
    }else if(App.state.current?.project_id===id)await Chats.load(App.currentId);else{UI.renderMessages();UI.updateTopbar();}await Chats.refreshList();Toast.show('Progetto eliminato','success');}catch(e){Toast.show(e.message,'error');}finally{this.busy=false;}}
};
