'use strict';
/* Gerviso — replies.js */
const REPLY_ACTIONS = [
  {group: 'Riscrivi', col: 1, items: [
    {id: 'concise',  label: 'Più conciso',          prompt: 'Riscrivi la tua ultima risposta in modo più conciso, mantenendo le informazioni essenziali.'},
    {id: 'expand',   label: 'Espandi',              prompt: 'Espandi la tua ultima risposta con più dettagli ed esempi.'},
    {id: 'simple',   label: 'Spiega più semplice',  prompt: 'Spiega la tua ultima risposta in modo più semplice, con parole di tutti i giorni.'},
    {id: 'formal',   label: 'Tono più formale',     prompt: 'Riscrivi la tua ultima risposta con un tono più formale.'},
    {id: 'friendly', label: 'Tono più amichevole',  prompt: 'Riscrivi la tua ultima risposta con un tono più amichevole e colloquiale.'},
    {id: 'grammar',  label: 'Correggi la grammatica', prompt: 'Correggi la grammatica e l’ortografia della tua ultima risposta senza cambiarne il contenuto. Restituisci solo il testo corretto.'},
  ]},
  {group: 'Trasforma in', col: 2, items: [
    {id: 'table',    label: 'Tabella',    prompt: 'Trasforma la tua ultima risposta in una tabella.'},
    {id: 'checklist', label: 'Checklist', prompt: 'Trasforma la tua ultima risposta in una checklist.'},
    {id: 'document', label: 'Documento',  prompt: 'Trasforma la tua ultima risposta in un documento ben strutturato, con titolo e sezioni.'},
    {id: 'code',     label: 'Codice',     prompt: 'Trasforma la tua ultima risposta in codice, indicando il linguaggio all’inizio di ogni blocco.'},
  ]},
  {group: 'Traduci', col: 1, items: [
    {id: 'to_en', label: 'In inglese', prompt: 'Traduci in inglese la tua ultima risposta.'},
    {id: 'to_it', label: 'In italiano', prompt: 'Traduci in italiano la tua ultima risposta.'},
  ]},
  {group: 'Vai avanti', col: 2, items: [
    {id: 'alternative', label: 'Una soluzione alternativa', prompt: 'Dammi una soluzione alternativa a quella della tua ultima risposta.'},
    {id: 'questions',   label: 'Domande di approfondimento', prompt: 'Suggerisci tre domande di approfondimento sul tema della tua ultima risposta.'},
    {id: 'next_steps',  label: 'Prossimi passi', prompt: 'Suggerisci i prossimi passi da fare, in base alla tua ultima risposta.'},
  ]},
];

const Replies = {
  find(id) {
    for (const g of REPLY_ACTIONS) for (const it of g.items) if (it.id === id) return it;
    return null;
  },

  close(restore = false) {
    if (!this.popup) return false;
    const {element, trigger} = this.popup;
    this.popup = null;
    element.remove();
    trigger.setAttribute('aria-expanded', 'false');
    if (restore) trigger.focus();
    return true;
  },

  // Apre il menu accanto al pulsante «Azioni» (se è già aperto lo chiude)
  menu(btn) {
    const same = this.popup?.trigger === btn;
    this.close();
    if (same) return;
    const rect = btn.getBoundingClientRect(), popup = document.createElement('div');
    popup.className = 'reply-menu';
    const column = n => `<div class="reply-col">` + REPLY_ACTIONS.filter(g => g.col === n).map(g =>
      `<div class="reply-group">${Utils.esc(g.group)}</div>` +
      g.items.map(it => `<button data-action="${it.id}" onclick="Replies.run('${it.id}')">${Utils.esc(it.label)}</button>`).join('')
    ).join('') + `</div>`;
    popup.innerHTML = column(1) + column(2);
    document.body.appendChild(popup);
    this.popup = {element: popup, trigger: btn};
    btn.setAttribute('aria-expanded', 'true');
    popup.querySelector('button').focus();
    popup.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      this.close(true);
    });
    // sotto il pulsante se c'è posto; altrimenti sopra; in ogni caso dentro la finestra e mai sopra il pulsante stesso
    const h = popup.offsetHeight, below = window.innerHeight - rect.bottom - 8, above = rect.top - 8;
    const top = (h > below && above > below) ? rect.top - h - 4 : rect.bottom + 4;
    popup.style.top = Math.max(8, Math.min(top, window.innerHeight - h - 8)) + 'px';
    popup.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - popup.offsetWidth - 8)) + 'px';
    popup.addEventListener('focusout', event => {
      if (event.relatedTarget && !popup.contains(event.relatedTarget) && event.relatedTarget !== btn) this.close();
    });
    setTimeout(() => document.addEventListener('click', event => {
      if (this.popup?.element === popup && !popup.contains(event.target)) this.close();
    }, {once: true}), 0);
  },

  // Dalla palette comandi: apre il menu della risposta più recente
  openLast() {
    const btn = [...document.querySelectorAll('.reply-btn')].pop();
    if (!btn) { Toast.show('Non c’è ancora una risposta su cui lavorare.', 'warn'); return; }
    btn.scrollIntoView({block: 'center'});
    this.menu(btn);
  },

  run(id) {
    this.close(true);
    const it = this.find(id);
    if (it) Chats.sendAction(it.prompt);
  }
};

/* ============================================================
   NAVIGAZIONE TRA I MESSAGGI
   ============================================================ */
const Nav = {
  container() { return $('#chatContainer'); },

  // Porta il messaggio precedente (dir < 0) o successivo (dir > 0) a PAD pixel dal bordo alto della vista.
  // Il messaggio già allineato lì (con un po' di tolleranza) conta come «quello attuale», altrimenti
  // «successivo» troverebbe sempre lo stesso messaggio.
  step(dir) {
    const PAD = 8, TOL = 4;
    const c = this.container();
    const msgs = [...c.querySelectorAll('.message')];
    if (!msgs.length) return;
    const top = c.getBoundingClientRect().top + PAD;
    let target = null;
    if (dir < 0) { for (const m of msgs) if (m.getBoundingClientRect().top < top - TOL) target = m; }
    else target = msgs.find(m => m.getBoundingClientRect().top > top + TOL) || null;
    if (!target) { if (dir > 0) this.toEnd(); return; }
    // senza animazione: con il tasto tenuto premuto ogni salto parte dalla posizione già raggiunta
    c.scrollTo({top: c.scrollTop + target.getBoundingClientRect().top - top, behavior: 'auto'});
  },

  toEnd() {
    const c = this.container();
    c.scrollTo({top: c.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  },

  // Il pulsante «vai all'ultimo messaggio» compare solo quando si è lontani dal fondo
  updateButton() {
    const c = this.container(), b = $('#goLastBtn');
    const far = c.scrollHeight - c.scrollTop - c.clientHeight > 240;
    b.hidden = !far;
    if (far) b.style.bottom = ($('.input-area').offsetHeight + 14) + 'px';
  }
};

