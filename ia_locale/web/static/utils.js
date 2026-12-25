'use strict';
/* Gerviso — utils.js */
const $ = (sel, root = document) => root.querySelector(sel);

/* ============================================================
   UTILITÀ
   ============================================================ */
const Utils = {
  esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  },
  time(ts) {
    return new Date(ts).toLocaleTimeString('it-IT', {hour: '2-digit', minute: '2-digit'});
  },
  dateGroup(ts) {
    const d = new Date(ts), now = new Date();
    const startOf = x => new Date(x.getFullYear(), x.getMonth(), x.getDate());
    const days = Math.round((startOf(now) - startOf(d)) / 86400000);
    if (days <= 0) return 'Oggi';
    if (days === 1) return 'Ieri';
    if (days < 7) return 'Ultimi 7 giorni';
    if (days < 30) return 'Ultimi 30 giorni';
    return d.toLocaleDateString('it-IT', {month: 'long', year: 'numeric'});
  },
  // Stima: circa 3,3 caratteri per token in italiano (la stessa del server)
  estimateTokens(text) { return Math.ceil((text || '').length / 3.3); },
  fmt(n) { return Number(n).toLocaleString('it-IT'); },
  // Dimensioni come le scrive Ollama (1 GB = 1 miliardo di byte)
  bytes(n) {
    n = Number(n) || 0;
    if (n === 0) return '0 GB';
    if (n >= 1e9) return (n / 1e9).toLocaleString('it-IT', {maximumFractionDigits: 1}) + ' GB';
    if (n >= 1e6) return Math.round(n / 1e6).toLocaleString('it-IT') + ' MB';
    return Math.max(Math.round(n / 1e3), 0).toLocaleString('it-IT') + ' KB';
  },
  async copy(text) {
    try { await navigator.clipboard.writeText(text); return; } catch (e) { /* ripiego sotto */ }
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) { /* niente da fare */ }
    ta.remove();
  },
  // Scarica un file di dati binari, passati come base64 (gli archivi .zip).
  async saveBytes(filename, base64, mime) {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], {type: mime || 'application/zip'}));
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
    return true;
  },

  async saveFile(filename, content, mime) {
    const url = URL.createObjectURL(new Blob([content], {type: mime || 'text/plain'}));
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
    return true;
  },
  throttle(fn, ms) {
    let last = 0, timer;
    return function (...args) {
      const remaining = ms - (Date.now() - last);
      if (remaining <= 0) { last = Date.now(); fn.apply(this, args); }
      else { clearTimeout(timer); timer = setTimeout(() => { last = Date.now(); fn.apply(this, args); }, remaining); }
    };
  },
  debounce(fn, ms) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  },

  /* ---- colori: il tema personalizzato calcola la tavolozza da tre scelte ---- */
  hexRgb(hex) {
    const v = hex.replace('#', '');
    return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
  },
  rgbHex(r, g, b) {
    return '#' + [r, g, b].map(x => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
  },
  // Mescola due colori: t = quanto del secondo (0..1). Serve per sfondare/chiarire.
  mix(a, b, t) {
    const [r1, g1, b1] = this.hexRgb(a), [r2, g2, b2] = this.hexRgb(b);
    return this.rgbHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
  },
  // La luminanza percepita (0 = nero, 1 = bianco) decide se uno sfondo è scuro o chiaro.
  luminance(hex) {
    const [r, g, b] = this.hexRgb(hex).map(x => x / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  },

  // Cosa fa un tasto premuto nella casella di scrittura: 'send' (invia), 'newline' (va a capo) o 'ignore'.
  // mode 'enter': Invio invia, Maiusc+Invio va a capo (Ctrl+Invio invia comunque).
  // mode 'ctrl_enter': Ctrl+Invio invia, Invio (anche con Maiusc) va a capo.
  sendDecision(e, mode) {
    if (e.key !== 'Enter' || e.isComposing) return 'ignore';
    if (mode === 'ctrl_enter') return (e.ctrlKey || e.metaKey) ? 'send' : 'newline';
    return e.shiftKey ? 'newline' : 'send';
  },

  // L'elemento dopo (dir = 1) o prima (dir = -1) di `current` nell'elenco, ricominciando dal capo opposto.
  // Se `current` non c'è nell'elenco parte dal primo (o dall'ultimo con dir = -1).
  nextItem(list, current, dir = 1) {
    if (!list.length) return null;
    const i = list.indexOf(current);
    if (i < 0) return dir < 0 ? list[list.length - 1] : list[0];
    return list[(i + (dir < 0 ? -1 : 1) + list.length) % list.length];
  },

  // ---- dati di ogni risposta -------------------------------------------------------------------------
  // Durata per le persone: «850 ms», «12,4 s», «1 min 5 s»
  fmtDuration(ms) {
    if (ms === null || ms === undefined || ms === '') return '';     // nessun dato: Number(null) varrebbe 0
    ms = Number(ms);
    if (!(ms >= 0)) return '';
    if (ms < 1000) return Math.floor(ms) + ' ms';
    const tenths = Math.round(ms / 100) / 10;
    if (tenths < 60) return tenths.toLocaleString('it-IT', {maximumFractionDigits: 1}) + ' s';
    const total = Math.round(ms / 1000), m = Math.floor(total / 60), r = total % 60;
    return r ? `${m} min ${r} s` : `${m} min`;
  },

  // La riga sotto una risposta: modello · durata · token · token/s (solo i dati che ci sono)
  replyMeta(m) {
    const parts = [];
    if (m.model) parts.push(m.model);
    if (m.total_ms !== null && m.total_ms !== undefined) parts.push(this.fmtDuration(m.total_ms));
    if (m.eval_tokens !== null && m.eval_tokens !== undefined) parts.push(`${this.fmt(m.eval_tokens)} token`);
    if (m.tok_s) parts.push(`${Number(m.tok_s).toLocaleString('it-IT', {maximumFractionDigits: 1})} token/s`);
    if (m.load_ms >= 1000) parts.push(`caricamento ${this.fmtDuration(m.load_ms)}`);
    if (m.finish === 'stopped') parts.push('interrotta');
    return parts.join(' · ');
  },

  // Cosa dire sotto una risposta che sembra tagliata (il motivo lo decide il server)
  truncNote(reason) {
    if (reason === 'length') return 'La risposta si è fermata per il limite di lunghezza: potrebbe essere incompleta.';
    if (reason === 'open_code') return 'Un blocco di codice non è chiuso: la risposta potrebbe essere tagliata.';
    return '';
  },

  // ---- libreria dei prompt -----------------------------------------------------------------------------
  // Minuscole e senza accenti, per cercare senza badare a come si scrive
  fold(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('it-IT'); },

  // Se il testo della casella è «/» seguito da lettere senza spazi, restituisce quelle lettere; altrimenti null.
  // Dentro una sezione già aperta (inSection) gli spazi sono ammessi («nuova chat»); un a capo no.
  slashQuery(value, inSection) {
    const m = (inSection ? /^\/([^\n]*)$/ : /^\/(\S*)$/).exec(String(value));
    return m ? m[1] : null;
  },

  // Il testo contiene tutte le parole cercate (senza badare a maiuscole e accenti); q vuota = sì
  looseMatch(q, text) {
    const words = this.fold(q).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const hay = this.fold(text);
    return words.every(w => hay.includes(w));
  },

  // Le sezioni del menu «/» il cui nome inizia con quello che si è scritto («pro» → Prompt)
  sectionMatches(list, q) {
    const f = this.fold(q);
    return f ? list.filter(sec => this.fold(sec.name).startsWith(f)) : list;
  },

  // Tutte le parole cercate devono comparire nel titolo, nella categoria o nel testo
  promptMatches(p, q) {
    const words = this.fold(q).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const hay = this.fold(`${p.title} ${p.category} ${p.text}`);
    return words.every(w => hay.includes(w));
  },

  // Il menu «/»: senza ricerca Preferiti, Usati di recente (al massimo 5) e poi le categorie;
  // un prompt compare una volta sola. Con la ricerca, un solo elenco: preferiti e titoli che iniziano così prima.
  promptSections(items, q, cats) {
    q = String(q || '').trim();
    const byTitle = (a, b) => a.title.localeCompare(b.title, 'it');
    if (q) {
      const f = this.fold(q), rank = p => (p.favorite ? 0 : 2) + (this.fold(p.title).startsWith(f) ? 0 : 1);
      const hits = items.filter(p => this.promptMatches(p, q))
        .sort((a, b) => rank(a) - rank(b) || (b.uses - a.uses) || byTitle(a, b));
      return hits.length ? [{name: 'Risultati', items: hits}] : [];
    }
    const used = new Set(), out = [];
    const take = (name, list, limit) => {
      const fresh = list.filter(p => !used.has(p.id)).slice(0, limit || list.length);
      if (!fresh.length) return;
      fresh.forEach(p => used.add(p.id));
      out.push({name, items: fresh});
    };
    take('Preferiti', items.filter(p => p.favorite).sort(byTitle));
    take('Usati di recente', items.filter(p => p.last_used_at).sort((a, b) => b.last_used_at - a.last_used_at), 5);
    (cats || []).forEach(c => take(c, items.filter(p => p.category === c).sort(byTitle)));
    return out;
  },

  // L'elenco della libreria (Impostazioni > Prompt). mode: 'all', 'favorites', 'recent' oppure una categoria
  promptList(items, q, mode, cats) {
    const order = c => { const i = (cats || []).indexOf(c); return i < 0 ? 999 : i; };
    let list = items.filter(p => this.promptMatches(p, q));
    if (mode === 'favorites') list = list.filter(p => p.favorite);
    else if (mode === 'recent') return list.filter(p => p.last_used_at).sort((a, b) => b.last_used_at - a.last_used_at);
    else if (mode && mode !== 'all') list = list.filter(p => p.category === mode);
    return list.sort((a, b) => (b.favorite - a.favorite) || (order(a.category) - order(b.category)) || a.title.localeCompare(b.title, 'it'));
  },

  // ---- importazione delle impostazioni: il riepilogo da mostrare prima di applicare ----------------------
  planSummary(plan) {
    const lines = [];
    if (plan.changes.length) {
      lines.push(plan.changes.length === 1 ? 'Cambierà 1 impostazione:' : `Cambieranno ${plan.changes.length} impostazioni:`);
      plan.changes.forEach(c => lines.push(`• ${c.label}: ${c.old} → ${c.new}`));
    }
    const list = names => names.slice(0, 5).join(', ') + (names.length > 5 ? ` e altre ${names.length - 5}` : '');
    if (plan.personas_new.length) lines.push(`${lines.length ? '\n' : ''}Persone nuove (${plan.personas_new.length}): ${list(plan.personas_new)}`);
    if (plan.personas_changed.length) lines.push(`${plan.personas_new.length || !lines.length ? '' : '\n'}Persone con istruzioni diverse, che verranno aggiornate (${plan.personas_changed.length}): ${list(plan.personas_changed)}`);
    if (plan.blocked && plan.blocked.length) lines.push('\nPreferenze locali escluse dall’importazione.');
    if (plan.ignored.length === 1) lines.push('\nNel file c’è 1 voce che non conosco: verrà ignorata.');
    else if (plan.ignored.length) lines.push(`\nNel file ci sono ${plan.ignored.length} voci che non conosco: verranno ignorate.`);
    plan.warnings.forEach(w => lines.push(`\n⚠ ${w}`));
    lines.push('\nLe chat e le note di memoria non vengono toccate. Le persone non vengono mai cancellate.');
    return lines.join('\n');
  },

  // Legge un file scelto dall'utente come testo (FileReader funziona anche nei WebKit più vecchi)
  readFile(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('Non riesco a leggere il file.'));
      r.readAsText(file);
    });
  },

  // Legge un testo CSV: riconosce da solo il separatore (, ; tab |) e gestisce le virgolette,
  // anche con righe a capo dentro una cella. Restituisce {rows: [[cella, …], …], delimiter}.
  parseCSV(text) {
    const src = String(text).replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
    const SEPS = [',', ';', '\t', '|'];
    const outside = (line, d) => {                      // quante volte compare d fuori dalle virgolette
      let quoted = false, n = 0;
      for (const ch of line) { if (ch === '"') quoted = !quoted; else if (ch === d && !quoted) n++; }
      return n;
    };
    const sample = src.split('\n').filter(l => l.trim()).slice(0, 10);
    let delim = ',', best = 0;
    for (const d of SEPS) {                              // vince il separatore con lo stesso numero in ogni riga
      const counts = sample.map(l => outside(l, d));
      const n = counts[0] || 0;
      if (n > best && counts.every(c => c === n)) { best = n; delim = d; }
    }
    if (!best && sample.length) {                        // righe irregolari: il più frequente nella prima
      for (const d of SEPS) { const n = outside(sample[0], d); if (n > best) { best = n; delim = d; } }
    }
    const rows = [];
    let row = [], cell = '', quoted = false;
    const endRow = () => { row.push(cell); cell = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; };
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (quoted) {
        if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
        else cell += c;
      } else if (c === '"' && cell === '') quoted = true;
      else if (c === delim) { row.push(cell); cell = ''; }
      else if (c === '\n') endRow();
      else cell += c;
    }
    if (cell !== '' || row.length) endRow();
    return {rows, delimiter: delim};
  },

  // Controlla un testo JSON e dice dov'è il primo errore (riga e colonna) con parole italiane.
  // Non usa JSON.parse: i messaggi cambiano da un motore all'altro e quello di WebKit non dà la posizione.
  jsonCheck(text) {
    const s = String(text);
    if (!s.trim()) return {ok: false, line: 1, col: 1, message: 'il blocco è vuoto'};
    let i = 0;
    const err = (msg, at) => { throw {at: at === undefined ? i : at, msg}; };
    const ws = () => { while (i < s.length && ' \t\n\r'.includes(s[i])) i++; };
    const show = c => c === undefined ? 'la fine del testo' : `«${c}»`;
    const string = () => {
      const start = i; i++;
      while (i < s.length) {
        const c = s[i];
        if (c === '"') { i++; return; }
        if (c === '\n') err('stringa non chiusa prima della fine della riga', start);
        if (c < ' ') err('carattere di controllo non ammesso dentro una stringa');
        if (c === '\\') {
          const n = s[i + 1];
          if (n === 'u') {
            if (!/^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) err('sequenza \\u non valida');
            i += 6; continue;
          }
          if (n === undefined || !'"\\/bfnrt'.includes(n)) err('sequenza con backslash non valida');
          i += 2; continue;
        }
        i++;
      }
      err('stringa non chiusa', start);
    };
    const number = () => {
      const re = /-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/y;
      re.lastIndex = i;
      const m = re.exec(s);
      if (!m) err('numero non valido');
      i += m[0].length;
    };
    const array = () => {
      const start = i; i++; ws();
      if (s[i] === ']') { i++; return; }
      for (;;) {
        value(); ws();
        const c = s[i];
        if (c === ',') { i++; ws(); if (s[i] === ']') err('virgola in più prima di «]»'); continue; }
        if (c === ']') { i++; return; }
        if (c === undefined) err('manca «]» per chiudere l’elenco aperto qui', start);
        err('manca una virgola oppure «]»');
      }
    };
    const object = () => {
      const start = i; i++; ws();
      if (s[i] === '}') { i++; return; }
      for (;;) {
        ws();
        if (s[i] === '}') err('virgola in più prima di «}»');
        if (s[i] === undefined) err('manca «}» per chiudere l’oggetto aperto qui', start);
        if (s[i] !== '"') err(s[i] === "'" ? 'i nomi vanno tra virgolette doppie (")' : `ci si aspetta un nome tra virgolette, trovato ${show(s[i])}`);
        string(); ws();
        if (s[i] !== ':') err(s[i] === undefined ? 'il testo finisce prima dei due punti' : 'manca «:» dopo il nome');
        i++; value(); ws();
        const c = s[i];
        if (c === ',') { i++; continue; }
        if (c === '}') { i++; return; }
        if (c === undefined) err('manca «}» per chiudere l’oggetto aperto qui', start);
        err('manca una virgola oppure «}»');
      }
    };
    let depth = 0;
    const value = () => {
      ws();
      const c = s[i];
      if (c === undefined) err('il testo finisce prima del previsto');
      if (c === '{' || c === '[') {
        if (depth >= 128) err('troppi livelli annidati per la verifica (massimo 128)');
        depth++;
        if (c === '{') object(); else array();
        depth--;
        return;
      }
      if (c === '"') return string();
      if (c === "'") err('le stringhe vogliono le virgolette doppie ("), non quelle singole');
      if (c === '-' || (c >= '0' && c <= '9')) return number();
      if (c === '/') err('i commenti non sono ammessi nel JSON');
      for (const word of ['true', 'false', 'null']) if (s.startsWith(word, i)) { i += word.length; return; }
      err(`carattere inatteso ${show(c)}`);
    };
    try {
      value(); ws();
      if (i < s.length) err('c’è altro testo dopo la fine del JSON');
    } catch (e) {
      let at = i, msg;
      if (e && e.msg) { at = e.at; msg = e.msg; }
      else if (e instanceof RangeError) msg = 'troppi livelli annidati';
      else throw e;
      const lines = s.slice(0, at).split('\n');
      return {ok: false, line: lines.length, col: lines[lines.length - 1].length + 1, message: msg};
    }
    return {ok: true};
  }
};

const Toast = {
  show(message, type='info', duration=3000) {
    const container = document.getElementById('toastContainer');
    const icons = {
      info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
      success: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>',
      error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M15 9l-6 6M9 9l6 6"/></svg>',
      warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>'
    };
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `${icons[type] || icons.info}<span>${Utils.esc(message)}</span>`;
    container.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .2s, transform .2s';
      el.style.opacity = '0'; el.style.transform = 'translateX(20px)';
      setTimeout(() => el.remove(), 200);
    }, duration);
  }
};


/* ============================================================
   MARKDOWN (a righe: il codice nei blocchi non viene mai reinterpretato)
   ============================================================ */
