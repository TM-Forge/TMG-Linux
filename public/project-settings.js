// Owner: Time And Time Studio
(function () {
  'use strict';
  async function request(url, body) {
    const response = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || 'Could not update settings.');
    return data;
  }
  function open() {
    if (document.getElementById('project-settings')) return;
    const project = window.currentProjectPath || '';
    const overlay = document.createElement('div'); overlay.id = 'project-settings'; overlay.className = 'modal-overlay solid';
    overlay.innerHTML = `<section class="modal project-settings-modal" role="dialog" aria-modal="true" aria-labelledby="build-settings-title"><header class="modal-header"><span class="modal-title" id="build-settings-title">Build Settings</span><button class="modal-close" aria-label="Close">×</button></header><div class="modal-body"><div class="project-settings-path"></div><p>Skip these files or folders when building your game. Enter one project-relative path per line.</p><label for="build-excludes">Excluded files and folders</label><textarea id="build-excludes" spellcheck="false" placeholder="art/source&#10;notes.txt"></textarea><div class="project-settings-status" role="status">Loading…</div></div><footer class="modal-footer"><button class="modal-btn" data-action="cancel">Cancel</button><button class="modal-btn primary" data-action="save" disabled>Save Settings</button></footer></section>`;
    document.body.appendChild(overlay);
    const input = overlay.querySelector('textarea');
    const status = overlay.querySelector('.project-settings-status'), save = overlay.querySelector('[data-action="save"]');
    const before = document.activeElement;
    overlay.querySelector('.project-settings-path').textContent = project || 'No project open';
    function close() { overlay.remove(); before?.focus(); }
    function show(message, error = false) { status.textContent = message; status.classList.toggle('error', error); }
    function exclusions() { return input.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean); }
    async function submit() {
      save.disabled = true; show('Saving…');
      try {
        const data = await request('/api/project/build-config', { project, exclude: exclusions() });
        if (!overlay.isConnected) return;
        input.value = data.config.exclude.join('\n'); show('Saved to .tmeconfig.');
        window.refreshExplorer?.();
      } catch (error) { if (overlay.isConnected) show(error.message, true); }
      finally { save.disabled = false; }
    }
    overlay.querySelector('.modal-close').onclick = close;
    overlay.querySelector('[data-action="cancel"]').onclick = close;
    save.onclick = submit;
    overlay.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!save.disabled) submit(); }
    });
    (async () => {
      if (!project) {
        input.disabled = true;
        return show('Open a project before editing build settings.');
      }
      try {
        const data = await request('/api/project/build-config?project=' + encodeURIComponent(project));
        if (!overlay.isConnected) return;
        input.value = data.config.exclude.join('\n'); save.disabled = false;
        show(data.warning || 'Stored in .tmeconfig.', !!data.warning);
        input.focus();
      } catch (error) { if (overlay.isConnected) show(error.message, true); }
    })();
  }
  window.TmgProjectSettings = { open };
})();
