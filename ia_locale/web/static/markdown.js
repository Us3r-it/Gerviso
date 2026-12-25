'use strict';
/* Gerviso — markdown.js */
const Markdown = {
  inline(src) {
    const codes = [];
    let s = Utils.esc(src.replace(/\u0000/g, ''));
    s = s.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
    s = s.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
         .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
         .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, '$1<em>$2</em>')
         .replace(/(^|[^\w])_([^_\s][^_]*?)_(?!\w)/g, '$1<em>$2</em>')
         .replace(/~~(.+?)~~/g, '<del>$1</del>')
         .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, u) =>
           /^(https?:\/\/|mailto:)/i.test(u) ? `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>` : m);
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
  },

  fileIcon(name) {
    const ext=String(name).match(/\.([a-z0-9]{1,10})$/i)?.[1].toLowerCase();
    const [type,mark]=({
      html:['html','</>'],htm:['html','</>'],css:['css','#'],js:['js','JS'],javascript:['js','JS'],
      pdf:['pdf','PDF'],txt:['text','≡'],md:['md','M↓'],markdown:['md','M↓'],
      csv:['grid','▦'],tsv:['grid','▦'],xlsx:['grid','▦'],json:['json','{}'],
      py:['py','Py'],python:['py','Py'],svg:['svg','◇'],ts:['css','TS']
    })[ext]||['other',''];
    return `<span aria-hidden="true" class="format-icon fmt-${type}">${mark?Utils.esc(mark):svg('file',19)}</span>`;
  },

  nameCache:new WeakMap(),
  async nameFiles(root){
    const chat=App.state.current;
    for(const body of root.querySelectorAll('.msg-body:not(.streaming)')){
      const cards=[...body.querySelectorAll('pre.file-card:not([data-partial])')];
      if(!cards.length)continue;
      if(!body.isConnected || chat!==App.state.current)return;
      const blocks=cards.map(({dataset:d})=>({info:d.info,before:d.before}));
      try{
        const title=chat?.title||'';
        const message=chat?.messages.find(m=>String(m.id)===body.closest('.message')?.dataset.id);
        const key=JSON.stringify([title,blocks]);
        const cached=message && this.nameCache.get(message);
        const names=cached?.key===key?cached.names:
          (await Net.post('/api/files/zip',{blocks,title,include_all:true,names_only:true})).names;
        if(message)this.nameCache.set(message,{key,names});
        cards.forEach((card,i)=>{
          if(!card.isConnected||!names[i])return;
          const name=names[i].split('/').pop();
          card.dataset.name=name;
          if(typeof Artifacts!=='undefined' && card.contains(Artifacts.opener))$('#artifactTitle').textContent=name;
          card.querySelector('.code-lang b').textContent=name;
          card.querySelector('.format-icon').outerHTML=this.fileIcon(name);
          card.querySelector('.file-download').setAttribute('aria-label','Scarica '+name);
          card.querySelector('summary').setAttribute('aria-label','Altre azioni per '+name);
        });
      }catch{ /* I nomi locali restano disponibili anche senza il server. */ }
    }
  },

  // `info` è tutto ciò che segue i tre apici: «python», oppure «python app.py» se il modello scrive il nome
  codeBlock(info, code, before, compact=false, streaming=false, allowArtifact=true) {
    const first = (info || '').split(/[\s:]/)[0];
    const lang = /\.[A-Za-z]\w{0,9}$/.test(first) ? first.split('.').pop() : first;   // «```app.py» → py
    const label = Utils.esc(lang || 'codice');
    const cls = lang ? ` class="language-${Utils.esc(lang)}"` : '';
    const low = (lang || '').toLowerCase();               // un blocco Markdown o CSV si può anche guardare «a posto»
    const view = (low === 'md' || low === 'markdown') ? 'Anteprima' : (low === 'csv' || low === 'tsv') ? 'Tabella' : '';
    const direct = /\blocal-ai-artifact\b/.test(info) && code==='[Artefatto separato]';
    const compatible=allowArtifact && ['html','htm','svg','md','markdown','mermaid'].includes(low);
    if(compact){
      const ext=({python:'py',javascript:'js',typescript:'ts',markdown:'md',bash:'sh'})[low]||low||'txt';
      const suggested=(info||'').split(/\s+/).find(t=>/^[\w-]+(?:[.][\w-]+)+$/.test(t));
      const name=suggested||(({html:'index',css:'style',js:'script'})[ext]||'codice')+'.'+ext;
      const filename=Utils.esc(name);
      const waiting=streaming==='writing'||(streaming===true && direct);
      const partial=streaming==='partial';
      const preview=!streaming && compatible;
      const lines=code.includes('\n')?code.split('\n').length+' righe':'1 riga';
      const desc=waiting?'Generazione in corso…':partial?'Blocco incompleto · '+lines:
        direct?label.toUpperCase()+' · Versioni disponibili':Utils.esc(lang.toUpperCase()||'Testo')+' · '+lines;
      const main=this.fileIcon(name)+'<span class="code-lang"><b>'+filename+'</b><small>'+desc+'</small></span>';
      const open=waiting?'<span class="file-main">'+main+'</span>':
        '<button class="file-main '+(preview?'artifact-open':'')+'" onclick="'+(preview?'Artifacts.open(this)':'Artifacts.openSource(this)')+'">'+main+'</button>';
      const download=streaming?'':'<button class="file-download code-save" title="Scarica file" aria-label="Scarica '+filename+'" onclick="Markdown.saveCode(this)">'+svg('download',18)+'</button>';
      const more=waiting?'':`<details class="file-options"><summary aria-label="Altre azioni per ${filename}" title="Altre azioni">${svg('dots',17)}</summary>
        <div><button class="code-copy code-toggle" onclick="Markdown.toggleCode(this)">Mostra codice</button>
        <button class="code-copy" onclick="Markdown.copyCode(this)">Copia</button>
        ${partial?'<button class="code-copy" onclick="Markdown.saveCode(this)">Salva codice parziale</button>':''}
        ${preview&&!direct?'<button class="code-copy" onclick="Artifacts.convert(this)">Converti</button>':''}
        ${!streaming&&view?'<button class="code-copy" data-label="'+view+'" onclick="Markdown.toggleView(this)">'+view+'</button>':''}</div></details>`;
      return `<pre class="compact-code file-card"${direct?' data-direct="true"':''}${partial?' data-partial="true"':''} data-lang="${label}" data-info="${Utils.esc(info||'')}" data-before="${Utils.esc(before||'')}"><div class="code-header">${open}${more}${download}</div><code${cls}></code></pre>`;
    }
    const artifactBtn=compatible?'<button class="code-copy artifact-open" onclick="Artifacts.open(this)">Apri</button>':'';
    const viewBtn = view ? `<button class="code-copy" data-label="${view}" onclick="Markdown.toggleView(this)">${view}</button>` : '';
    return `<pre${direct?' data-direct="true"':''} data-lang="${label}" data-info="${Utils.esc(info || '')}" data-before="${Utils.esc(before || '')}"><div class="code-header"><span class="code-lang">${direct?'Artefatto · ':''}${label}</span>` +
           `<span class="code-actions">${artifactBtn}${viewBtn}<button class="code-copy code-save" onclick="Markdown.saveCode(this)">Salva come file</button>` +
           `<button class="code-copy" onclick="Markdown.copyCode(this)">Copia</button></span></div>` +
           `<code${cls}>${Utils.esc(code)}</code></pre>`;
  },

  render(text, compact=false, streaming=false, allowArtifact=true) {
    if (!text) return '';
    text = text.replace(/\r\n?/g, '\n');
    const originalLines=text.split('\n').length;
    if ((text.match(/^\s*```/gm) || []).length % 2) text += '\n```';   // blocco ancora aperto (streaming)
    const lines = text.split('\n'), out = [];
    let i = 0, para = [], label = '';        // label: ultima riga di testo prima di un blocco di codice
    const flush = () => {
      if (para.length) { out.push('<p>' + para.map(l => this.inline(l)).join('<br>') + '</p>'); para = []; }
    };
    const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    while (i < lines.length) {
      const line = lines[i];
      let m;
      if ((m = line.match(/^\s*```([\w+#.:/-]*)(?:[ \t]+([^`]*?))?\s*$/))) {
        flush();
        const code = [];
        i++;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i++]);
        i++;
        out.push(this.codeBlock((m[1] + (m[2] ? ' ' + m[2] : '')).trim(), code.join('\n'), label, compact, i>originalLines?(streaming?'writing':'partial'):streaming, allowArtifact));
        label = '';
        continue;
      }
      if (line.trim()) label = line.trim().slice(0, 200);
      if (!line.trim()) { flush(); i++; continue; }
      if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
        flush(); out.push(`<h${m[1].length}>${this.inline(m[2])}</h${m[1].length}>`); i++; continue;
      }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push('<hr>'); i++; continue; }
      if (/^>\s?/.test(line)) {
        flush();
        const quote = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''));
        out.push('<blockquote>' + quote.map(l => this.inline(l)).join('<br>') + '</blockquote>');
        continue;
      }
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      if (ordered || /^\s*[-*+]\s+/.test(line)) {
        flush();
        const re = ordered ? /^\s*\d+[.)]\s+(.*)$/ : /^\s*[-*+]\s+(.*)$/, items = [];
        while (i < lines.length && re.test(lines[i])) items.push(lines[i++].match(re)[1]);
        const tag = ordered ? 'ol' : 'ul';
        out.push(`<${tag}>` + items.map(t => `<li>${this.inline(t)}</li>`).join('') + `</${tag}>`);
        continue;
      }
      if (line.includes('|') && i + 1 < lines.length &&
          /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
        flush();
        const head = cells(line), rows = [];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(cells(lines[i++]));
        out.push('<table><tr>' + head.map(c => `<th>${this.inline(c)}</th>`).join('') + '</tr>' +
                 rows.map(r => '<tr>' + r.map(c => `<td>${this.inline(c)}</td>`).join('') + '</tr>').join('') + '</table>');
        continue;
      }
      para.push(line);
      i++;
    }
    flush();
    if(!compact)return out.join('\n');
    const groups=[];
    let count=0,last=-1;
    for(let k=0;k<out.length;k++){
      if(!out[k].startsWith('<pre ')){groups.push(out[k]);continue;}
      let rows='';
      do{
        if(!out[k].includes(' data-partial="true"'))count++;
        rows+=out[k++];
      }while(out[k]?.startsWith('<pre '));
      k--;
      last=groups.push('<div class="file-group">'+rows+'</div>')-1;
    }
    if(!streaming && count>1){
      const label=out.some(x=>x.startsWith('<pre ')&&x.includes(' data-partial="true"'))?
        'Scarica i file completi (.ZIP)':'Scarica tutti i file (.ZIP)';
      groups[last]=groups[last].slice(0,-6)+'<div class="zip-row"><button onclick="Markdown.saveZip(this)">'+svg('archive',17)+label+'</button></div></div>';
    }
    return groups.join('\n');
  },

  // Tabella HTML da righe CSV (al massimo `limit` righe: il resto resta nel codice)
  csvTable(rows, limit = 200) {
    if (!rows.length) return '<p>Il blocco è vuoto.</p>';
    const cols = Math.max(...rows.map(r => r.length));
    const cell = (tag, r, k) => `<${tag}>${Utils.esc((r[k] || '').trim())}</${tag}>`;
    const line = (tag, r) => '<tr>' + Array.from({length: cols}, (_, k) => cell(tag, r, k)).join('') + '</tr>';
    const shown = rows.slice(1, limit + 1);
    return `<div class="csv-table-wrap"><table class="csv-table"><thead>${line('th', rows[0])}</thead><tbody>${shown.map(r => line('td', r)).join('')}</tbody></table></div>` +
           (rows.length - 1 > limit ? `<p class="csv-more">Mostrate ${limit} righe su ${rows.length - 1}: le altre sono nel codice.</p>` : '');
  },

  // Anteprima di un testo Markdown. I blocchi di codice dentro l'anteprima diventano semplici riquadri
  // (senza pulsanti), così non si confondono con i blocchi veri del messaggio.
  previewHTML(text) {
    const box = document.createElement('div');
    box.innerHTML = this.render(text);
    box.querySelectorAll('pre').forEach(p => {
      const d = document.createElement('div');
      d.className = 'pv-code';
      const c = p.querySelector('code');
      d.textContent = c ? c.textContent : '';
      p.replaceWith(d);
    });
    return box.innerHTML;
  },

  // «Anteprima» (Markdown) e «Tabella» (CSV): mostra o nasconde la vista al posto del codice.
  // Il codice resta nella pagina: «Copia» e «Salva come file» continuano a usare quello.
  async toggleView(btn) {
    const pre = btn.closest('pre');
    if (!pre) return;
    const body = pre.closest('.msg-body');
    if (body && body.classList.contains('streaming')) { Toast.show('Aspetta la fine della risposta.', 'warn'); return; }
    const open = pre.querySelector(':scope > .code-preview');
    if (open) { open.remove(); pre.classList.remove('previewing'); btn.textContent = btn.dataset.label; if(pre.classList.contains('compact-code')&&!pre.classList.contains('code-expanded'))await this.toggleCode(pre.querySelector('.code-toggle'));return; }
    let code;try{code=await this.source(pre);}catch(e){Toast.show(e.message,'error');return;}
    const view = document.createElement('div');
    view.className = 'code-preview';
    const lang = (pre.dataset.lang || '').toLowerCase();
    view.innerHTML = (lang === 'csv' || lang === 'tsv') ? this.csvTable(Utils.parseCSV(code).rows) : this.previewHTML(code);
    pre.appendChild(view);
    pre.classList.add('previewing');
    btn.textContent = 'Codice';
  },

  // Dopo la fine della risposta: controllo dei blocchi JSON e numeri di riga (se acceso nelle impostazioni).
  // Il testo che compare viene da CSS (data-t, data-n): non entra nel testo del messaggio, quindi non si
  // copia, non si salva e non sposta la selezione.
  decorate(root) {
    const numbers = !!(App.state.settings && App.state.settings.line_numbers);
    root.querySelectorAll(root.matches?.('.msg-body')?'pre':'.msg-body:not(.streaming) pre').forEach(pre => {
      const code = pre.querySelector(':scope > code');
      if (!code || (pre.classList.contains('compact-code') && !pre.classList.contains('code-expanded'))) return;
      if ((pre.dataset.lang || '').toLowerCase() === 'json' && !pre.querySelector('.code-badge')) {
        const r = Utils.jsonCheck(code.textContent);
        const badge = document.createElement('span');
        badge.className = 'code-badge ' + (r.ok ? 'ok' : 'err');
        badge.dataset.t = r.ok ? 'JSON valido' : `JSON non valido — riga ${r.line}, colonna ${r.col}: ${r.message}`;
        badge.title = badge.dataset.t;
        pre.querySelector('.code-lang').after(badge);
      }
      if (numbers && !pre.querySelector(':scope > .ln')) {
        const text = code.textContent;
        let n = text.split('\n').length;
        if (text.endsWith('\n')) n--;
        const ln = document.createElement('span');
        ln.className = 'ln';
        ln.setAttribute('aria-hidden', 'true');
        ln.dataset.n = Array.from({length: Math.max(n, 1)}, (_, k) => k + 1).join('\n');
        pre.insertBefore(ln, code);
        pre.classList.add('numbered');
      }
    });
  },

  fencedSources(text) {
    const lines=(text||'').replace(/\r\n?/g,'\n').split('\n'),out=[];
    for(let i=0;i<lines.length;i++)if(/^\s*```([\w+#.:/-]*)(?:[ \t]+([^`]*?))?\s*$/.test(lines[i])){
      const code=[];i++;while(i<lines.length&&!/^\s*```\s*$/.test(lines[i]))code.push(lines[i++]);out.push(code.join('\n'));
    }
    return out;
  },
  async source(pre) {
    const msg=pre.closest('.message'),block=msg?[...msg.querySelectorAll('.msg-body pre[data-lang]')].indexOf(pre):-1;
    const m=App.state.current?.messages.find(m=>String(m.id)===msg?.dataset.id);
    const revision=m?.revisions?.[block];
    if(revision && !m.joinedCode)
      return (await Net.get(`/api/messages/${m.id}/artifacts/${block}?revision=${revision}`)).code;
    if(!pre.dataset.direct || m?.joinedCode){
      if(!pre.classList.contains('compact-code'))return pre.querySelector('code').textContent;
      if(!m||block<0)throw new Error('Codice non disponibile. Riapri la conversazione.');
      const value=this.fencedSources(m.joinedCode || m.content)[block];if(value===undefined)throw new Error('Blocco non disponibile.');return value;
    }
    const data=await Net.get(`/api/messages/${Number(msg.dataset.id)}/artifacts/${block}?metadata=1`);
    return (await Net.get(`/api/messages/${Number(msg.dataset.id)}/artifacts/${block}?revision=${data.versions.at(-1).revision}`)).code;
  },
  async toggleCode(btn) {
    const pre=btn.closest('pre');
    if(pre.classList.contains('code-expanded')) {pre.classList.remove('code-expanded','numbered');btn.textContent='Mostra codice';const code=pre.querySelector('code');code.textContent='';delete code.dataset.highlighted;pre.querySelector('.ln')?.remove();pre.querySelector('.code-badge')?.remove();return;}
    try {const code=pre.querySelector('code');code.textContent=await this.source(pre);if(!pre.isConnected)return;pre.classList.add('code-expanded');btn.textContent='Nascondi codice';this.highlight(pre);this.decorate(pre.closest('.msg-body'));} catch(e){Toast.show(e.message,'error');}
  },
  async copyCode(btn) {
    let code;try{code=await this.source(btn.closest('pre'));}catch(e){Toast.show(e.message,'error');return;}
    Utils.copy(code).then(() => {
      btn.textContent = 'Copiato!';
      setTimeout(() => { btn.textContent = 'Copia'; }, 1500);
    });
  },

  // «Salva come file»: il nome lo propone il server, poi «Salva con nome» lo conferma
  async saveCode(btn) {
    const pre = btn.closest('pre'), body = btn.closest('.msg-body');
    if (body && body.classList.contains('streaming')) { Toast.show('Aspetta la fine della risposta.', 'warn'); return; }
    const blocks = body ? [...body.querySelectorAll('pre')] : [pre];
    let name = pre.dataset.name || pre.querySelector('.code-lang b')?.textContent || 'codice.txt';
    try {
      const chat = App.state.current;
      if(!pre.classList.contains('file-card'))name = (await Net.post('/api/files/name', {
        info: pre.dataset.info || '', before: pre.dataset.before || '', title: (chat && chat.title) || '',
        index: blocks.indexOf(pre) + 1, total: blocks.length})).filename;
    } catch (e) { /* resta il nome semplice */ }
    let code;try{code=await this.source(pre);}catch(e){Toast.show(e.message,'error');return;}
    if (!code.endsWith('\n')) code += '\n';
    if (App.state.settings.save_mode === 'ask') {
      if (await Utils.saveFile(name, code, 'text/plain')) Toast.show(`Download avviato: ${name}`, 'info');
      return;
    }
    try {
      const r = await Net.post('/api/files/save', {name, content: code});
      Toast.show(`Salvato in ${r.path}`, 'success', 5000);
    } catch (e) { Toast.show(e.message, 'error', 6000); }
  },

  // «Salva i file in .zip»: tutti i blocchi di codice di un messaggio, in un archivio
  async saveZip(btn) {
    const msg = btn.closest('.message');
    let blocks;try{blocks=await Promise.all([...msg.querySelectorAll('pre[data-lang]:not([data-partial])')].map(async pre => ({info:pre.dataset.info||'',before:pre.dataset.before||'',code:await this.source(pre)})));}catch(e){Toast.show(e.message,'error');return;}
    if (!blocks.length) return;
    const chat = App.state.current, ask = App.state.settings.save_mode === 'ask';
    try {
      const r = await Net.post('/api/files/zip', {blocks, include_all:true, title: (chat && chat.title) || '', save: !ask});
      if (!ask) { Toast.show(`${r.count} file salvati in ${r.path}`, 'success', 6000); return; }
      if (await Utils.saveBytes(r.filename, r.data)) Toast.show(`Download avviato: ${r.filename}`, 'info');
    } catch (e) { Toast.show(e.message, 'error', 6000); }
  },

  highlight(root) {
    if (!window.hljs) return;
    root.querySelectorAll(root.matches?.('pre')?'code':'pre code').forEach(el => {
      if (el.dataset.highlighted || (el.closest('pre').classList.contains('compact-code') && !el.closest('pre').classList.contains('code-expanded'))) return;
      try { hljs.highlightElement(el); el.dataset.highlighted = 'true'; } catch (e) { /* linguaggio sconosciuto */ }
    });
  }
};

/* ============================================================
   RETE: dialogo con il server locale
   ============================================================ */
