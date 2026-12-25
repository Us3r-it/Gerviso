'use strict';
/* Gerviso — app.js */
document.addEventListener('keydown', e => {
  if (e.defaultPrevented) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !Modals.top && !Dialog.isOpen()) { e.preventDefault(); Workspace.toggleMapSearch(true); return; }
  if (e.key === 'F11') { e.preventDefault(); UI.toggleFullscreen(); return; }
  const overlay = Modals.top;
  if(overlay?.id==='settingsModal' && (e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='f'){
    e.preventDefault();
    $('#settingsFind').focus();
    $('#settingsFind').select();
    return;
  }
  if (overlay && (e.key === 'Tab' || e.key === 'Escape')) {
    Modals.keydown(e);
    return;
  }
  if (overlay && overlay.id !== 'cmdOverlay') return;
  if (!overlay) {
    const file = Artifacts.coversChat();
    const sidebar = innerWidth<=900 && $('#sidebar').classList.contains('open');
    if (e.key==='Tab' && (file || (sidebar && !UI.chatMenu))) {
      Modals.keydown(e, file ? $('#artifactPanel') : $('#sidebar'));
      return;
    }
    if (e.key==='Escape' && file) {
      e.preventDefault();
      Artifacts.close();
      return;
    }
    if (e.key==='Escape' && sidebar && !UI.chatMenu) {
      e.preventDefault();
      UI.toggleSidebar();
      return;
    }
  }
  const mod = e.metaKey || e.ctrlKey;
  const cmdOpen = $('#cmdOverlay').classList.contains('show');
  if (mod && e.key === 'k') { e.preventDefault(); Commands.open(); return; }
  if (mod && e.key === ',') { e.preventDefault(); Modals.openSettings(); return; }
  if (mod && e.key === 'n') { e.preventDefault(); Chats.new(); return; }
  if (mod && e.key === 'b') { e.preventDefault(); UI.toggleSidebar(); return; }
  if (mod && e.shiftKey && e.key.toLowerCase() === 'm') { e.preventDefault(); UI.cycleModel(1); return; }
  if (cmdOpen) {
    if (e.key === 'Escape') { e.preventDefault(); Commands.close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); Commands.navigate(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); Commands.navigate(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); Commands.run(Commands.selected); }
    return;
  }
  if (e.altKey && !mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault(); Nav.step(e.key === 'ArrowUp' ? -1 : 1); return;
  }
  if (e.key === 'Escape') {
    if (UI.chatMenu) { UI.closeChatMenu(true); e.preventDefault(); return; }
    if (Replies.close(true)) { e.preventDefault(); return; }
    if (Workspace.closeTransient()) { e.preventDefault(); return; }
    if(!$('#artifactPanel').hidden){Artifacts.close();e.preventDefault();return;}
    Modals.closeAll(); Replies.close(); Chats.endSelect();
    if (App.state.streaming) Chats.stop();
  }
});

document.addEventListener('click', e => {
  if (e.target.id === 'cmdOverlay') Commands.close();
});

/* ============================================================
   AVVIO
   ============================================================ */
document.addEventListener('DOMContentLoaded', async () => {
  Workspace.init();
  window.matchMedia('(max-width: 600px)').addEventListener('change',()=>UI.updateKeyHints());
  CtxMenu.init();
  document.querySelectorAll('#settingsModal .tab').forEach(button => {
    button.addEventListener('click', () => Settings.selectCategory(button.dataset.tab));
  });

  const input = $('#input');
  input.addEventListener('input', () => { UI.autoResize(); Slash.update(); });
  input.addEventListener('blur', () => Slash.close());
  let lastHint = 0;
  input.addEventListener('keydown', e => {
    if (Slash.key(e)) return;                      // con il menu «/» aperto, le frecce, Invio ed Esc sono suoi
    if (Utils.sendDecision(e, App.state.settings.send_key) !== 'send') return;   // altrimenti va a capo
    e.preventDefault();
    if (!App.state.streaming) { Chats.send(); return; }
    // Mentre l'IA scrive si può preparare il messaggio, ma il tasto di invio non la interrompe: si ferma con Esc o con Stop
    if (Date.now() - lastHint > 4000) {
      lastHint = Date.now();
      Toast.show('L’IA sta ancora scrivendo. Premi Esc per fermarla, poi invia.', 'info', 2500);
    }
  });
  $('#chatContainer').addEventListener('scroll', Utils.throttle(() => Nav.updateButton(), 100), {passive: true});
  $('#chatSearch').addEventListener('input', Utils.debounce(e => UI.filterChats(e.target.value), 200));
  $('#personaSelect').addEventListener('change', () => UI.onPersonaChange());
  $('#fileInput').addEventListener('change', e => Attach.addFiles(e.target.files));
  $('#settingsFile').addEventListener('change', e => Settings.onSettingsFile(e.target.files[0]));
  Attach.initDrop(); Attach.render();
  Commands.init();
  UI.updateSendBtn();

  try { await App.bootstrap(); }
  catch (e) {
    $('#chatInner').innerHTML = `<div class="notice err">${Utils.esc(e.message)}</div>`;
  }
  setTimeout(() => { if(document.activeElement===document.body) input.focus(); }, 100);
});

// pagehide segnala l'uscita dalla pagina. Ridurre la finestra non è un'uscita.
const GervisoSession = {
  ended: false,
  channel: typeof BroadcastChannel === 'function' ? new BroadcastChannel('gerviso-session') : null,

  async quit() {
    const ok = await Dialog.confirm('Esci da Gerviso?',
      'Gerviso si fermerà per tutte le schede di questa sessione. Le risposte in corso verranno interrotte. Le bozze non salvate e le chat temporanee andranno perse.',
      'Esci', true);
    if (!ok) return;
    try {
      await Net.post('/api/session/quit', {confirm:true});
      this.channel?.postMessage('quit');
      this.finish();
    } catch (e) { Toast.show(e.message, 'error'); }
  },

  finish() {
    if (this.ended) return;
    this.ended = true;
    clearInterval(App._beat);
    this.channel?.close();
    const message = document.createElement('main');
    message.className = 'notice';
    message.tabIndex = -1;
    message.textContent = 'Gerviso è chiuso. Puoi chiudere questa scheda.';
    document.body.replaceChildren(message);
    message.focus();
  }
};
document.addEventListener('DOMContentLoaded', () => {
  GervisoSession.channel?.addEventListener('message', e => {
    if (e.data === 'quit') GervisoSession.finish();
  });
  window.addEventListener('pagehide', () => {
    if (!GervisoSession.ended) {
      fetch('/api/session/leave', {method:'POST', headers:Net.headers(), keepalive:true}).catch(() => {});
    }
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && !GervisoSession.ended) Net.post('/api/session/restore', {}).catch(() => {});
  });
});
