'use strict';
/* Gerviso — network.js */
const Net = {
  tab: globalThis.crypto?.randomUUID?.() || String(Math.random()).slice(2),
  token: (document.querySelector('meta[name="ia-token"]') || {}).content || '',
  headers() { return {'Content-Type': 'application/json', 'X-IA-Tab': this.tab, 'X-IA-Token': this.token}; },
  async call(method, url, body) {
    let res;
    try {
      res = await fetch(url, {method, headers: this.headers(), body: body === undefined ? undefined : JSON.stringify(body)});
    } catch (e) {
      throw new Error('Il programma locale non risponde. Chiudi e riapri Gerviso.');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* risposta senza corpo */ }
    if (!res.ok) {
      const err = new Error((data && data.message) || `Errore ${res.status}`);
      err.kind = data && data.kind;
      throw err;
    }
    return data;
  },
  get(url) { return this.call('GET', url); },
  post(url, body) { return this.call('POST', url, body || {}); },
  put(url, body) { return this.call('PUT', url, body); },
  patch(url, body) { return this.call('PATCH', url, body); },
  del(url) { return this.call('DELETE', url); },

  // Caricamento di un file allegato (i byte viaggiano senza conversioni)
  async upload(file) {
    let res;
    try {
      res = await fetch('/api/attachments', {method: 'POST', body: file, headers: {
        'X-IA-Tab': this.tab, 'X-IA-Token': this.token, 'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name)}});
    } catch (e) {
      throw new Error('Il programma locale non risponde. Chiudi e riapri Gerviso.');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* risposta senza corpo */ }
    if (!res.ok) throw new Error((data && data.message) || `Errore ${res.status}`);
    return data;
  },

  // Risposta in diretta: una riga JSON per evento
  async stream(url, body, onEvent) {
    const res = await fetch(url, {method: 'POST', headers: this.headers(), body: JSON.stringify(body)});
    if (!res.ok) {
      let data = null;
      try { data = await res.json(); } catch (e) { /* niente */ }
      const error=new Error((data && data.message) || `Errore ${res.status}`);error.kind=data?.kind;throw error;
    }
    const reader = res.body.getReader(), decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      buf += decoder.decode(value, {stream: true});
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) onEvent(JSON.parse(line));
      }
    }
  }
};

/* ============================================================
   FINESTRE DI CONFERMA E DI INSERIMENTO (al posto di confirm/prompt)
   ============================================================ */
const Dialog = {
  open(o) {
    return new Promise(resolve => {
      const ov = $('#dlgOverlay'), inp = $('#dlgInput'), ok = $('#dlgOk'), cancel = $('#dlgCancel');
      $('#dlgTitle').textContent = o.title;
      $('#dlgText').textContent = o.text || '';
      $('#dlgRememberRow').hidden=!o.remember;
      $('#dlgRemember').checked=false;
      inp.style.display = o.input ? 'block' : 'none';
      inp.value = o.value || '';
      ok.textContent = o.ok || 'OK';
      ok.className = 'btn ' + (o.danger ? 'btn-danger' : 'btn-primary');
      const done = v => { Modals.close('dlgOverlay'); ov.onkeydown = ok.onclick = cancel.onclick = null; resolve(v); };
      ok.onclick = () => done(o.input ? inp.value : o.remember ? {remember:$('#dlgRemember').checked} : true);
      cancel.onclick = () => done(o.input ? null : false);
      ov.onkeydown = e => {
        if (e.key === 'Enter' && e.target === inp) { e.preventDefault(); ok.click(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel.click(); }
      };
      Modals.open('dlgOverlay', o.input ? inp : o.danger ? cancel : ok);
      if (o.input) inp.select();
    });
  },
  confirm(title, text, ok = 'Conferma', danger = false) { return this.open({title, text, ok, danger}); },
  prompt(title, value, ok = 'Salva') { return this.open({title, value, ok, input: true}); },
  isOpen() { return $('#dlgOverlay').classList.contains('show'); }
};

/* ============================================================
   STATO
   ============================================================ */
