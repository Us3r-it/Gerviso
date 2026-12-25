'use strict';
/* Gerviso — models.js */
const KEEP_ALIVE_LABELS = {
  predefinito: 'Predefinito di Ollama (5 minuti)', '5m': '5 minuti', '15m': '15 minuti',
  '30m': '30 minuti', '1h': '1 ora', '4h': '4 ore', sempre: 'Disattiva liberazione automatica', immediato: 'Immediatamente'
};

const Models = {
  refreshTicket: 0,
  data: null,           // ultimo stato ricevuto dal server
  timer: null,
  busy: false,          // un'azione (libera, elimina) è in corso
  pull: null,           // scaricamento in corso: {model, status, total, completed, streamId}

  open() {
    Modals.closeAll(); Workspace.openManagement();
    this.render(); this.refresh();
  },

  async refresh(silent) {
    const ticket=++this.refreshTicket;
    let data;
    try { data=await Net.get('/api/models/manage'); }
    catch {
      data={installed:[],running:[],error:{message:'Stato di Ollama non disponibile. Riprova tra poco.'},
            keep_alive:App.state.settings.keep_alive};
    }
    if(ticket!==this.refreshTicket)return;
    this.data=data;
    if(data.error && !silent)Toast.show(data.error.message,'error');
    this.render(); this.updateBadge(); Workspace.renderSession();
  },

  // «In RAM: 5,6 GB» accanto al contesto, nella parte bassa della chat
  updateBadge() {
    const d = this.data, wrap = $('#memWrap'), el = $('#memInfo');
    if (!d || d.error || !App.state.models.includes(UI.selectedModel()) || Workspace.destination(UI.selectedModel()) || d.running.some(m=>m.ram==null)) { wrap.hidden = true; return; }
    const ram = d.running.reduce((sum, m) => sum + m.ram, 0);
    el.textContent = d.running.length ? `RAM totale modelli: ${Utils.bytes(ram)}` : 'Nessun modello in RAM';
    wrap.hidden = false;
  },

  expiry(iso) {
    const ms = Date.parse(iso) - Date.now();
    if (Number.isNaN(ms)) return '';
    if (ms > 30 * 86400000) return 'resta in memoria finché non la liberi';
    if (ms < 30000) return 'sta per essere liberato';
    const min = Math.round(ms / 60000);
    if (min < 60) return `si libera tra ${min} min`;
    return `si libera tra ${Math.floor(min / 60)} h ${min % 60} min`;
  },

  render() {
    const d = this.data;
    const err = $('#modelsError');
    err.style.display = d && d.error ? 'block' : 'none';
    err.textContent = d && d.error ? d.error.message : '';
    if (!d) return;

    // barra della RAM
    const sys = d.system, ram = d.running.reduce((sum, m) => sum + m.ram, 0);
    if (sys && !d.error && !d.running.some(m=>m.ram==null) && !Workspace.destination('')) {
      const used = Math.max(sys.total - sys.available, 0), models = Math.min(ram, used);
      const pct = x => (x / sys.total * 100).toFixed(1);
      $('#memBar').innerHTML = `<span class="seg models" style="width:${pct(models)}%"></span><span class="seg other" style="width:${pct(used - models)}%"></span>`;
      $('#memLegend').innerHTML =
        `<span><i class="seg models"></i>Modelli ${Utils.bytes(ram)}</span>` +
        `<span><i class="seg other"></i>Altri programmi ${Utils.bytes(used - models)}</span>` +
        `<span>Liberi ${Utils.bytes(sys.available)} su ${Utils.bytes(sys.total)}</span>`;
    } else {
      $('#memBar').innerHTML = '';
      $('#memLegend').textContent = sys
        ? `RAM del computer · ${Utils.bytes(sys.available)} liberi su ${Utils.bytes(sys.total)}. Ripartizione non disponibile.`
        : 'Non riesco a leggere la RAM del computer.';
    }

    // modelli caricati ora
    $('#memRunning').innerHTML = d.running.length ? d.running.map(m => `
      <div class="mrow">
        <div class="mrow-main">
          <div class="mrow-name" title="${Utils.esc(m.name)}">${Utils.esc(m.name)}</div>
          <div class="mrow-sub"><span>${m.ram==null?'RAM non disponibile':Utils.bytes(m.ram)+' di RAM'}</span>${m.context_length ? `<span>contesto ${Utils.fmt(m.context_length)}</span>` : ''}<span>${Utils.esc(this.expiry(m.expires_at))}</span></div>
        </div>
        <button class="btn btn-secondary btn-sm" data-model="${Utils.esc(m.name)}" onclick="Models.unload(this.dataset.model)">Libera</button>
      </div>`).join('')
      : `<div class="empty-note">${d.error ? '' : 'Nessun modello è caricato: la RAM è libera. Il primo messaggio lo caricherà (alcuni secondi).'}</div>`;
    $('#memUnloadAll').disabled = !d.running.length || this.busy;
    $('#memUnloadAll').style.display = d.running.length > 1 ? '' : 'none';

    // tempo in memoria
    const sel = $('#keepAliveSelect');
    if (document.activeElement !== sel) {
      sel.innerHTML = Object.keys(KEEP_ALIVE_LABELS).map(k => `<option value="${k}">${KEEP_ALIVE_LABELS[k]}</option>`).join('');
      sel.value = d.keep_alive;
    }

    // modelli installati
    const running = new Set(d.running.map(m => m.name));
    $('#modelList').innerHTML = d.installed.length ? d.installed.map(m => {
      const share = sys && !Workspace.destination('') ? m.size / sys.total : 0;
      const tags = (running.has(m.name) ? '<span class="pill on">in memoria</span>' : '') +
                   (m.name === d.default_model ? '<span class="pill">predefinito</span>' : '');
      const warn = share > 0.5 ? '<div class="mrow-warn">Pesa più di metà della RAM: potrebbe essere molto lento o non entrare.</div>' : '';
      return `<div class="mrow">
        <div class="mrow-main">
          <div class="mrow-name" title="${Utils.esc(m.name)}"><span class="model-name-text">${Utils.esc(m.name)}</span><span class="model-tags">${tags}</span></div>
          <div class="mrow-sub"><span>${m.size?Utils.bytes(m.size)+' sul disco':'Dimensione non disponibile'}</span>${m.parameter_size ? `<span>${Utils.esc(m.parameter_size)} parametri</span>` : ''}${m.quantization ? `<span>${Utils.esc(m.quantization)}</span>` : ''}${share ? `<span>${Math.round(share * 100)}% della RAM</span>` : ''}</div>
          ${warn}
        </div>
        <button class="icon-btn" title="Elimina dal disco" data-model="${Utils.esc(m.name)}" onclick="Models.remove(this.dataset.model)">${svg('trash', 15)}</button>
      </div>`;
    }).join('') : `<div class="empty-note">${d.error ? '' : 'Nessun modello installato. Scaricane uno qui sotto.'}</div>`;
    this.renderPull();
  },

  renderPull() {
    const p = this.pull;
    $('#pullBox').style.display = p ? 'block' : 'none';
    $('#pullBtn').disabled = !!p; $('#pullInput').disabled = !!p;
    if (!p) return;
    const pct = p.total ? Math.min(100, p.completed / p.total * 100) : 0;
    $('#pullFill').style.width = pct.toFixed(1) + '%';
    $('#pullText').textContent = p.total
      ? `${p.model}: ${p.status} ${Utils.bytes(p.completed)} di ${Utils.bytes(p.total)} (${Math.floor(pct)}%)`
      : `${p.model}: ${p.status}`;
    $('#pullCancel').disabled = !p.streamId || !!p.stopping;
  },

  async setKeepAlive(value) {
    try {
      const r = await Net.put('/api/config', {keep_alive: value});
      App.state.settings = r.config;
      if (this.data) this.data.keep_alive = r.config.keep_alive;
      $('#settingKeepAlive').value=r.config.keep_alive;
      Toast.show('Salvato: ' + KEEP_ALIVE_LABELS[value].toLowerCase(), 'success');
    } catch (e) { Toast.show(e.message, 'error'); this.refresh(true); }
  },

  async unload(name) {
    if (this.busy) return;
    this.busy = true; this.render();
    try {
      this.data = await Net.post('/api/models/unload', name ? {model: name} : {});
      ++this.refreshTicket;
      Toast.show('Memoria liberata', 'success');
    } catch (e) { Toast.show(e.message, 'error', 6000); }
    this.busy = false; this.render(); this.updateBadge(); Workspace.renderSession();
  },

  async remove(name) {
    const d = this.data, info = d && d.installed.find(m => m.name === name);
    let text = `Eliminare «${name}»${info?.size ? ` (libera ${Utils.bytes(info.size)} sul disco)` : ''}? Per riaverlo dovrai scaricarlo di nuovo.`;
    if (d && d.default_model === name) text += ' È il modello predefinito: dopo averlo eliminato scegline un altro in Impostazioni.';
    if (!await Dialog.confirm('Elimina modello', text, 'Elimina', true)) return;
    try {
      this.data = await Net.post('/api/models/delete', {model: name});
      ++this.refreshTicket;
      Toast.show('Modello eliminato', 'success');
    } catch (e) { Toast.show(e.message, 'error', 6000); return; }
    this.render(); this.updateBadge();
    App.refreshModels(false).catch(() => {});
  },

  async startPull() {
    if (this.pull) return;
    const name = $('#pullInput').value.trim();
    const errBox = $('#pullError');
    errBox.style.display = 'none';
    if (!name) { Toast.show('Scrivi il nome del modello, per esempio qwen3.5:4b.', 'warn'); return; }
    this.pull = {model: name, status: 'Avvio…', total: 0, completed: 0, streamId: null, stopping: false};
    this.renderPull();
    let failure = null, result = null;
    try {
      await Net.stream('/api/models/pull', {model: name}, ev => {
        const p = this.pull;
        if (!p) return;
        if (ev.type === 'start') { p.streamId = ev.stream_id; p.model = ev.model; }
        else if (ev.type === 'progress') {
          p.status = ev.status;                                  // i totali non tornano mai indietro
          p.total = Math.max(p.total, ev.total); p.completed = Math.max(p.completed, ev.completed);
        }
        else if (ev.type === 'error') failure = ev;
        else if (ev.type === 'done') result = ev;
        this.renderPull();
      });
    } catch (e) { failure = {message: e.message}; }
    const finished = this.pull ? this.pull.model : name;
    this.pull = null; this.renderPull();
    if (failure) { errBox.textContent = failure.message; errBox.style.display = 'block'; }
    else if (result && result.stopped) Toast.show('Scaricamento annullato. Se lo riavvii, Ollama riparte da dove era arrivato.', 'info', 6000);
    else if (result && result.complete) {
      $('#pullInput').value = '';
      Toast.show(`«${finished}» è pronto`, 'success');
    } else Toast.show('Lo scaricamento si è fermato prima della fine. Riprova.', 'warn', 6000);
    this.refresh(true);
    App.refreshModels(false).catch(() => {});
  },

  async cancelPull() {
    const p = this.pull;
    if (!p || !p.streamId || p.stopping) return;
    p.stopping = true; p.status = 'Annullo…'; this.renderPull();
    try { await Net.post('/api/models/pull/stop', {stream_id: p.streamId}); } catch (e) { /* finirà da solo */ }
  }
};

// Memoria personale: note che vengono aggiunte alle istruzioni di ogni chat
