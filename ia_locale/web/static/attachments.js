'use strict';
/* Gerviso — attachments.js */
const Attach = {
  items: [],      // {key, id, name, kind, pages, page_tokens, first, last, status: 'reading' | 'ready'}
  seq: 0,

  pick() { $('#fileInput').click(); },

  async addFiles(files) {
    const batch=Array.from(files), items=this.items;
    $('#fileInput').value = '';
    for (const file of batch) {
      if (!this.owns(items)) break;
      if (items.length >= 5) { Toast.show('Puoi allegare al massimo 5 file per messaggio.', 'warn'); break; }
      await this.upload(file,items);
    }
  },

  release(id) {
    if(id)Net.del(`/api/attachments/${id}`).catch(()=>{});
  },
  owns(items) {
    return items===this.items || [...Chats.drafts.values()].some(d=>d.attached===items);
  },
  async upload(file,items=this.items) {
    const report=message=>{
      if(items===this.items)this.showError(message);
      else if(this.owns(items))Toast.show('Allegato in un’altra chat · '+message,'error');
    };
    if (file.size > 25 * 1024 * 1024) {
      report(`«${file.name}» è troppo grande (massimo 25 MB).`);
      return;
    }
    const item = {key: ++this.seq, name: file.name, bytes:file.size, status: 'reading', pages: 1, page_tokens: [], first: 1, last: 1};
    items.push(item);
    if(items===this.items){this.render(); UI.updateSendBtn();}
    let r;
    try {
      r = await Net.upload(file);
      if(!this.owns(items))return this.release(r.id);
      if(r.kind==='image'){
        item.preview=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve('data:'+r.image_mime+';base64,'+String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});
        const caps=await Workspace.getCapabilities(UI.selectedModel());if(items===this.items&&!caps?.includes('vision'))Toast.show('Seleziona un modello che supporta Vision prima di inviare.','warn');
      }
      if(!this.owns(items))return this.release(r.id);
      Object.assign(item, r, {status: 'ready', first: 1, last: r.pages});
    } catch (e) {
      this.release(r?.id);
      items.splice(items.indexOf(item),1);
      report(e.message || `Impossibile leggere «${file.name}».`);
    }
    if(items===this.items){this.render(); UI.updateContext(); UI.updateSendBtn();}
  },

  // Gli errori degli allegati parlano di un gesto appena fatto (per esempio un file trascinato
  // che non si può leggere): dopo qualche secondo se ne vanno da soli. Gli avvisi che invece
  // descrivono una situazione (Ollama spento, contesto pieno) restano finché non cambia.
  showError(text) {
    const notice = {type: 'err', text};
    App.state.notice = notice;
    UI.renderMessages();
    setTimeout(() => {
      if (App.state.notice === notice) { App.state.notice = null; UI.renderMessages(); }
    }, 8000);
  },

  tokens(item) {
    if (item.status === 'reading') return 0;
    return (item.page_tokens || []).slice(item.first - 1, item.last).reduce((a, b) => a + b, 0);
  },
  pendingTokens() { return this.items.reduce((sum, i) => sum + this.tokens(i), 0); },
  busy() { return this.items.some(i => i.status === 'reading'); },
  payload() { return this.items.filter(i => i.status === 'ready').map(i => ({id: i.id, first: i.first, last: i.last})); },
  snapshot() { return this.items.map(i => ({...i})); },
  clear() { this.items = []; this.render(); },
  restore(items) { this.items = items; this.render(); UI.updateContext(); UI.updateSendBtn(); },

  remove(key) {
    const item = this.items.find(i => i.key === key);
    if(!item || item.status==='reading')return;
    this.items.splice(this.items.indexOf(item),1);
    this.release(item.id);
    this.render(); UI.updateContext(); UI.updateSendBtn();
  },

  setRange(key, which, value) {
    const item = this.items.find(i => i.key === key);
    if (!item) return;
    let v = parseInt(value, 10);
    if (!v) v = which === 'first' ? 1 : item.pages;
    item[which] = Math.max(1, Math.min(item.pages, v));
    if (item.first > item.last) { if (which === 'first') item.last = item.first; else item.first = item.last; }
    this.render(); UI.updateContext();
  },

  showPreview(name,src){$('#imageTitle').textContent=name;$('#imagePreview').src=src;Modals.open('imageModal');},
  closePreview(){Modals.close('imageModal');$('#imagePreview').removeAttribute('src');},
  pendingPreview(key){const item=this.items.find(i=>i.key===key);if(item?.preview)this.showPreview(item.name,item.preview);},
  async savedPreview(id){try{const d=await Net.get(`/api/attachments/${id}/image`);if(['image/png','image/jpeg','image/webp'].includes(d.image_mime))this.showPreview(d.name,'data:'+d.image_mime+';base64,'+d.image_data);}catch(e){Toast.show(e.message,'error');}},
  hydrateThumbnails(){
    this.observer?.disconnect();
    const chat=App.currentId;
    if(this.thumbChat!==chat){this.thumbChat=chat;this.thumbCache=new Map();}
    const cache=this.thumbCache||(this.thumbCache=new Map());
    const buttons=document.querySelectorAll('.vision-saved-thumb[data-image-id]');
    const paint=(button,src)=>{if(!button.isConnected)return;const thumb=button.querySelector('img');thumb.src=src;thumb.hidden=false;button.querySelector('span').hidden=true;};
    if(!buttons.length)return;
    this.observer=new IntersectionObserver(entries=>{for(const entry of entries){
      if(!entry.isIntersecting)continue;const button=entry.target,id=button.dataset.imageId;this.observer.unobserve(button);
      if(cache.has(id)){paint(button,cache.get(id));continue;}
      this.thumbQueue=(this.thumbQueue||Promise.resolve()).then(async()=>{
        if(!button.isConnected||this.thumbCache!==cache)return;
        let bitmap,canvas,image;
        try{
          if(cache.has(id)){paint(button,cache.get(id));return;}
          const response=await fetch('/api/attachments/'+id+'/binary',{headers:Net.headers()});if(!response.ok||!button.isConnected)return;const blob=await response.blob();
          const width=Number(button.dataset.imageWidth),height=Number(button.dataset.imageHeight),scale=Math.min(1,144/Math.max(width,height)),w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
          canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
          if(typeof createImageBitmap==='function'){
            bitmap=await createImageBitmap(blob,{resizeWidth:w,resizeHeight:h});canvas.getContext('2d').drawImage(bitmap,0,0,w,h);
          }else{image=new Image();const url=URL.createObjectURL(blob);try{image.src=url;await image.decode();canvas.getContext('2d').drawImage(image,0,0,w,h);}finally{URL.revokeObjectURL(url);}}
          if(this.thumbCache!==cache||!button.isConnected)return;
          const src=canvas.toDataURL('image/png');cache.set(id,src);while(cache.size>64)cache.delete(cache.keys().next().value);paint(button,src);
        }catch(e){/* original preview remains available */}finally{bitmap?.close();if(image)image.removeAttribute('src');if(canvas)canvas.width=canvas.height=0;}
      });
    }});buttons.forEach(b=>this.observer.observe(b));
  },
  render() {
    const box = $('#attachChips'), limit = Projects.effective().num_ctx || 8192;
    let tooBig = null;
    const chips = this.items.map(i => {
      const name=Utils.esc(i.name), reading=i.status==='reading', image=i.kind==='image';
      const tok=this.tokens(i), over=!image && tok>limit;
      if(over)tooBig=i;
      const ext=Utils.esc((i.name.match(/\.([a-z0-9]{1,6})$/i)?.[1]||'file').toUpperCase());
      const size=i.bytes<1024?i.bytes+' B':i.bytes>=1048576?(i.bytes/1048576).toFixed(1)+' MB':Math.ceil(i.bytes/1024)+' KB';
      const meta=reading?'Lettura in corso…':[image?i.image_width+'×'+i.image_height:ext,i.bytes!=null?size:'','~'+Utils.fmt(tok)+' token'].filter(Boolean).join(' · ');
      const icon=image?`<button type="button" class="image-thumb" title="Anteprima" onclick="Attach.pendingPreview(${i.key})"><img src="${Utils.esc(i.preview)}" alt="${name}"></button>`:`<span class="file-symbol">${Markdown.fileIcon(i.name)}</span>`;
      const num=(which,v)=>`<input aria-label="${which==='first'?'Prima':'Ultima'} pagina di ${name}" class="range" type="number" min="1" max="${i.pages}" value="${v}" onchange="Attach.setRange(${i.key},'${which}',this.value)">`;
      const range=!image && i.pages>1?`<div class="page-range">Pagine ${num('first',i.first)} – ${num('last',i.last)} di ${i.pages}</div>`:'';
      return `<div class="input-attachment${over?' over':''}" aria-busy="${reading}">${icon}<div class="file-info"><div class="name" dir="auto" title="${name}">${name}</div><span class="meta">${meta}</span></div>
        ${reading?'':`<button type="button" class="remove" title="Rimuovi" aria-label="Rimuovi ${name}" onclick="Attach.remove(${i.key})">${svg('x',15)}</button>`}${range}</div>`;
    }).join('');
    const warn = tooBig
      ? `<div class="attach-warn">«${Utils.esc(tooBig.name)}» è più grande del contesto (${Utils.fmt(limit)} token): il modello ne vedrebbe solo una parte. Scegli meno pagine oppure aumenta il contesto in Impostazioni.</div>` : '';
    box.innerHTML = chips + warn;
    box.style.display = this.items.length ? 'flex' : 'none';
  },

  // Trascinare un file sulla finestra lo allega (e impedisce che la pagina venga sostituita dal file)
  initDrop() {
    const wrap = $('#inputWrapper');
    const input = $('#input');
    input.addEventListener('paste',e=>{const files=Array.from(e.clipboardData?.files||[]).filter(f=>['image/png','image/jpeg','image/webp'].includes(f.type));if(!files.length)return;e.preventDefault();this.addFiles(files.map(f=>new File([f],f.name&&/\.(png|jpe?g|webp)$/i.test(f.name)?f.name:'screenshot.'+({'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[f.type]),{type:f.type})));});
    let depth = 0;
    const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    const guide=$('#dropGuide');
    let timer;
    const hide=()=>{
      clearTimeout(timer);
      depth=0;
      guide.hidden=true;
      wrap.classList.remove('dragover');
    };
    const show=e=>{
      if(!hasFiles(e))return;
      e.preventDefault();
      if(Modals.top){hide();return;}
      if(e.type==='dragenter')depth++;
      const free=5-this.items.length;
      e.dataTransfer.dropEffect=free>0?'copy':'none';
      if(guide.hidden){
        guide.querySelector('strong').textContent=free>0?'Rilascia qui i file':'Hai già allegato 5 file';
        guide.querySelector('span').textContent=free>0?'Documenti fino a 25 MB · Immagini fino a 5 MB · '+(free===1?'1 posto libero':free+' posti liberi'):'Rimuovi un allegato per aggiungerne un altro.';
        guide.hidden=false;
        wrap.classList.add('dragover');
      }
      clearTimeout(timer);
      timer=setTimeout(hide,1500);
    };
    for(const type of ['dragenter','dragover'])window.addEventListener(type,show,true);
    window.addEventListener('dragleave',()=>{if(!guide.hidden && --depth<=0)hide();},true);
    for(const type of ['dragend','blur','pagehide'])window.addEventListener(type,hide,true);
    window.addEventListener('keydown',e=>{if(e.key==='Escape')hide();},true);
    window.addEventListener('drop', e => {
      hide();
      if (!hasFiles(e)) return;
      e.preventDefault();
      if(!Modals.top)this.addFiles(e.dataTransfer.files);
    }, true);
    // Difesa aggiuntiva per i browser dove l'inserimento testuale del percorso
    // può avvenire sul controllo stesso prima che l'evento arrivi a window.
    ['dragenter', 'dragover', 'drop'].forEach(type => {
      input.addEventListener(type, e => { if (hasFiles(e)) { e.preventDefault(); e.stopPropagation(); } }, true);
    });
  }
};

/* ============================================================
   INTERFACCIA
   ============================================================ */
