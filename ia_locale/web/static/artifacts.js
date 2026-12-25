'use strict';
/* Sources are text until explicitly opened. The sandbox never receives the API token. */
const Artifacts = {
  request:0, state:null, mode:'preview', target:null, versionTicket:0,
  markTarget(){if(!this.state||this.state.dirty||App.state.streaming)return Toast.show('Salva prima la bozza e attendi la fine della risposta.','warn');if(!Number.isInteger(this.state.revision))return;this.target={mid:this.state.mid,block:this.state.block,chat:this.state.chat,revision:this.state.revision};$('#artifactTarget').hidden=false;$('#artifactTargetLabel').textContent='Modifica artefatto · v'+this.target.revision;this.toggle(true);if(this.coversChat())this.close(true);$('#input').focus();},
  enabled:false,
  toggle(on=!this.enabled){
    this.enabled=on;
    const b=$('#artifactMode');
    b.setAttribute('aria-pressed',String(on));
    b.title=on?'Artifacts acceso':'Artifacts spento';
    if(!on)this.clearTarget();
  },
  clearTarget(){this.target=null;$('#artifactTarget').hidden=true;},
  async refresh(){
    const state=this.state;
    if(!state)return;
    const data=await Net.get(`/api/messages/${state.mid}/artifacts/${state.block}?metadata=1`);
    if(this.state!==state)return;
    Object.assign(state,data);
    this.selectVersions();
    if(state.dirty){
      $('#artifactVersion').value=state.revision;
      return Toast.show('Nuova versione disponibile. La bozza resta aperta.','warn');
    }
    await this.choose(data.versions.at(-1).revision,true);
  },
  async convert(btn){
    const msg=btn.closest('.message'),pre=btn.closest('pre');if(!msg||!pre||App.state.streaming)return;
    const mid=Number(msg.dataset.id),block=[...msg.querySelectorAll('.msg-body pre[data-lang]')].indexOf(pre);
    if(!await this.guard())return;
    const chat=App.currentId;try{await Net.post(`/api/messages/${mid}/artifacts/${block}/convert`,{});if(chat!==App.currentId)return;await Chats.reloadCurrent();UI.renderMessages();UI.updateContext();const refreshed=[...document.querySelectorAll(`.message[data-id="${mid}"] .msg-body pre[data-lang]`)][block];if(refreshed)await this.open(refreshed.querySelector('.artifact-open'));}catch(e){Toast.show(e.message,'error');}
  },
  present(btn,sourceOnly){
    this.opener=btn;
    const panel=$('#artifactPanel');
    panel.hidden=false;
    $('#artifactTitle').textContent=btn.querySelector('.code-lang b')?.textContent||'Codice';
    $('#artifactEditor').readOnly=sourceOnly;
    for(const el of panel.querySelectorAll('[data-view="preview"],#artifactModify,#artifactVersion,#artifactCode button'))
      el.hidden=sourceOnly;
    panel.querySelector('.artifact-header button:last-child').focus({preventScroll:true});
  },
  async openSource(btn){
    const pre=btn.closest('pre'),msg=btn.closest('.message');
    if(!pre || !msg || !await this.guard() || !pre.isConnected)return;
    const ticket=++this.request;
    try{
      const code=await Markdown.source(pre);
      if(ticket!==this.request||!pre.isConnected)return;
      const mid=msg.dataset.id;
      this.state={chat:App.currentId,mid:mid==='tmp-a'?mid:Number(mid),sourceOnly:true,
        block:[...msg.querySelectorAll('.file-card')].indexOf(pre)};
      this.present(btn,true);
      $('#artifactEditor').value=code;
      this.show('code');
      $('#artifactInfo').textContent=pre.dataset.partial?'Blocco incompleto. La risposta è stata interrotta.':'Codice in sola lettura';
    }catch(e){Toast.show(e.message,'error');}
  },
  async open(btn) {
    const msg=btn.closest('.message'), pre=btn.closest('pre');
    if(!msg || !pre || msg.querySelector('.streaming')) return Toast.show('Attendi la fine della risposta.','warn');
    const mid=Number(msg.dataset.id), block=[...msg.querySelectorAll('.msg-body pre[data-lang]')].indexOf(pre);
    if(!Number.isInteger(mid)||mid<=0||block<0) return;
    if(this.state?.dirty && !await Dialog.confirm('Artefatto modificato','Scartare le modifiche non salvate?','Scarta',true))return;
    const ticket=++this.request, chat=App.currentId;
    try {
      const data=await Net.get(`/api/messages/${mid}/artifacts/${block}?metadata=1`);
      if(ticket!==this.request||chat!==App.currentId)return;
      this.state={...data,mid,block,chat,dirty:false};$('#artifactEditor').value='';this.release();
      this.present(btn,false);
      this.selectVersions(); await this.choose(data.versions.at(-1).revision,true);
    } catch(e){Toast.show(e.message,'error');}
  },
  selectVersions(){const sel=$('#artifactVersion');sel.replaceChildren(...this.state.versions.map(v=>new Option(v.revision===0?'Originale':'Versione '+v.revision,v.revision)));},
  async choose(value,force=false){
    if(!this.state)return;
    if(!force&&this.state.dirty&&!await Dialog.confirm('Artefatto modificato','Scartare le modifiche non salvate?','Scarta',true)){$('#artifactVersion').value=this.state.revision;return;}
    const v=this.state.versions.find(x=>x.revision===Number(value));if(!v)return;
    const state=this.state,ticket=++this.versionTicket,edit=state.edit;
    try{
      const data=await Net.get(`/api/messages/${state.mid}/artifacts/${state.block}?revision=${v.revision}`);
      if(this.state!==state||ticket!==this.versionTicket)return;
      if(edit!==state.edit){
        $('#artifactVersion').value=state.revision;
        return;
      }
      state.revision=v.revision;
      state.dirty=false;
      $('#artifactVersion').value=String(v.revision);
      $('#artifactEditor').value=data.code;
      this.show('preview');
    }catch(e){
      if(this.state!==state||ticket!==this.versionTicket)return;
      if(Number.isInteger(state.revision))$('#artifactVersion').value=state.revision;
      else await this.close(true);
      Toast.show(e.message,'error');
    }
  },
  edited(){if(this.state){this.state.dirty=true;this.state.edit=(this.state.edit||0)+1;}},
  release(){const box=$('#artifactPreview');if(box)box.replaceChildren();},
  show(mode){
    if(!this.state)return;this.release();this.mode=mode;
    for(const tab of document.querySelectorAll('.artifact-tools [data-view]'))tab.setAttribute('aria-pressed',String(tab.dataset.view===mode));
    $('#artifactCode').hidden=mode!=='code';$('#artifactPreview').hidden=mode!=='preview';
    $('#artifactInfo').textContent=this.state.dirty?'Bozza non salvata. Il codice non viene eseguito automaticamente.':'Anteprima isolata; gli script sono disattivati all’apertura.';
    if(mode==='code')return;
    const lang=this.state.language;
    if(lang==='mermaid'){$('#artifactInfo').textContent='Mermaid: sorgente disponibile; rendering nativo non incluso in questa versione.';this.showCodeOnly();return;}
    this.frame(false);
    if(lang==='html'||lang==='svg'){
      const btn=document.createElement('button');btn.className='btn btn-secondary';btn.textContent='Esegui JavaScript (solo codice fidato)';btn.onclick=()=>this.frame(true);$('#artifactPreview').prepend(btn);
    }
  },
  showCodeOnly(){
    for(const tab of document.querySelectorAll('.artifact-tools [data-view]'))
      tab.setAttribute('aria-pressed',String(tab.dataset.view==='code'));
    $('#artifactCode').hidden=false;$('#artifactPreview').hidden=true;this.mode='code'; },
  frame(active){
    this.release();if(!this.state)return;
    const raw=$('#artifactEditor').value, lang=this.state.language;
    // Opaque origin, no storage/API access, no forms/popups/top navigation. CSP blocks normal subresource requests.
    // Browser sandbox cannot forbid every self-navigation; active mode is explicit and labelled accordingly.
    const policy="default-src 'none'; script-src "+(active?"'unsafe-inline'":"'none'")+"; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; media-src data:; object-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";
    let content=lang==='markdown'?Markdown.previewHTML(raw):raw;
    if(!active){const t=document.createElement('template');t.innerHTML=content;t.content.querySelectorAll('script,iframe,frame,object,embed,meta,link,base,form,foreignObject').forEach(e=>e.remove());for(const e of t.content.querySelectorAll('*'))for(const a of [...e.attributes])if(/^on/i.test(a.name)||['ping','action','formaction','srcdoc','target'].includes(a.name.toLowerCase())||(/(?:^|:)href$/i.test(a.name)&&!a.value.startsWith('#')))e.removeAttribute(a.name);content=t.innerHTML;}
    const frame=document.createElement('iframe');frame.title='Anteprima isolata dell’artefatto';frame.setAttribute('sandbox',active?'allow-scripts':'');frame.referrerPolicy='no-referrer';
    frame.srcdoc='<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:system-ui;margin:16px;overflow-wrap:anywhere}svg{max-width:100%}pre{white-space:pre-wrap}</style></head><body>'+content+'</body></html>';
    $('#artifactPreview').append(frame);
    if(active)$('#artifactInfo').textContent='JavaScript attivo in origine isolata. Connessioni usuali bloccate; il codice può tentare di navigare il proprio riquadro. Non eseguire codice non fidato.';
  },
  async save(){
    const state=this.state;
    if(!state || state.sourceOnly || state.saving || !Number.isInteger(state.revision))return;
    const code=$('#artifactEditor').value, edit=state.edit, ticket=this.versionTicket;
    state.saving=true;
    try{
      const data=await Net.post(`/api/messages/${state.mid}/artifacts/${state.block}`,{code,metadata:true});
      const latest=data.versions.at(-1).revision;
      const message=App.state.current?.messages.find(m=>m.id===state.mid);
      if(message && App.currentId===state.chat){
        (message.revisions??={})[state.block]=latest;
        const card=document.querySelectorAll(`.message[data-id="${state.mid}"] .file-card`)[state.block];
        if(card){
          if(card.classList.contains('code-expanded'))await Markdown.toggleCode(card.querySelector('.code-toggle'));
          card.querySelector('.code-preview')?.remove();
          card.classList.remove('previewing');
          const view=card.querySelector('[data-label]');
          if(view)view.textContent=view.dataset.label;
        }
      }
      if(this.state!==state)return;
      Object.assign(state,data);
      this.selectVersions();
      if(ticket!==this.versionTicket || edit!==state.edit){
        $('#artifactVersion').value=state.revision;
        return Toast.show('Versione salvata. Le modifiche successive restano in bozza.','info');
      }
      state.revision=latest;
      state.dirty=false;
      $('#artifactVersion').value=latest;
      this.show('preview');
      Toast.show('Versione salvata.','success');
    }catch(e){Toast.show(e.message,'error');}
    finally{state.saving=false;}
  },
  copy(){if(this.state)Utils.copy($('#artifactEditor').value).then(()=>Toast.show('Codice copiato.','success')).catch(e=>Toast.show(e.message,'error'));},
  download(){if(!this.state)return;const url=URL.createObjectURL(new Blob([$('#artifactEditor').value],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=$('#artifactTitle').textContent;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);Toast.show('Download dell’artefatto avviato','info');},
  coversChat(){
    const panel=$('#artifactPanel');
    return !panel.hidden && (innerWidth<=900 || panel.classList.contains('full'));
  },
  full(){
    const panel=$('#artifactPanel');
    const full=panel.classList.toggle('full');
    panel.querySelector('[data-icon="maximize"]').setAttribute('aria-pressed',String(full));
  },
  async close(force=false){if(!force&&this.state?.dirty&&!await Dialog.confirm('Artefatto modificato','Scartare la bozza non salvata?','Scarta',true))return;this.request++;this.release();this.state=null;$('#artifactEditor').value='';$('#artifactVersion').replaceChildren();$('#artifactPanel').hidden=true;$('#artifactPanel').classList.remove('full');
    $('#artifactPanel [data-icon="maximize"]').setAttribute('aria-pressed','false');
    if(!force && this.opener?.isConnected)this.opener.focus({preventScroll:true});
    this.opener=null;},
  async guard(){return !this.state?.dirty||await Dialog.confirm('Artefatto modificato','Scartare la bozza non salvata?','Scarta',true);},
  sync(){if(this.target&&(this.target.chat!==App.currentId||!App.state.current?.messages.some(m=>m.id===this.target.mid)))this.clearTarget();if(this.state&&(this.state.chat!==App.currentId||!App.state.current?.messages.some(m=>m.id===this.state.mid)))this.close(true);}
};
