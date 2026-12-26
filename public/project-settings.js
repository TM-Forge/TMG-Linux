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
    overlay.innerHTML = `<section class="modal project-settings-modal" role="dialog" aria-modal="true" aria-labelledby="project-settings-title">
      <header class="modal-header"><span class="modal-title" id="project-settings-title">Project Settings</span><button class="modal-close" aria-label="Close">×</button></header>
      <div class="modal-body">
        <div class="project-settings-path"></div>
        <p>Settings are stored in <code>.tmeconfig</code> at the project root. Put <code>icon.png</code> in the project root to use it automatically for Android, Windows and Linux native exports.</p>
        <section class="project-settings-section">
          <h3>Build exclusions</h3>
          <label for="build-excludes">Excluded files and folders</label>
          <textarea id="build-excludes" spellcheck="false" placeholder="art/source&#10;notes.txt"></textarea>
          <div class="project-settings-hint">One project-relative path per line. Excluded files stay on disk but are skipped during build and native export.</div>
        </section>
        <section class="project-settings-section">
          <h3>Native export (TMR)</h3>
          <div class="project-settings-grid">
            <label for="native-studio-name">Studio Name<input id="native-studio-name" type="text" spellcheck="false" placeholder="Time And Time Studio"></label>
            <label for="native-title">Title<input id="native-title" type="text" spellcheck="false" placeholder="Project name"></label>
            <label for="native-app-id">App ID<input id="native-app-id" type="text" spellcheck="false" placeholder="com.example.mygame"></label>
            <label for="native-version-name">Version name<input id="native-version-name" type="text" spellcheck="false" placeholder="1.0.0"></label>
            <label for="native-version-code">Version code<input id="native-version-code" type="number" min="1" step="1" placeholder="1"></label>
            <label for="native-width">Width<input id="native-width" type="number" min="1" max="16384" step="1" placeholder="1280"></label>
            <label for="native-height">Height<input id="native-height" type="number" min="1" max="16384" step="1" placeholder="720"></label>
            <label for="native-orientation">Orientation<select id="native-orientation"><option value="">default (landscape)</option><option value="landscape">landscape</option><option value="portrait">portrait</option></select></label>
            <label for="native-icon">Icon PNG<input id="native-icon" type="text" spellcheck="false" placeholder="icon.png (auto from root)"></label>
          </div>
          <label class="project-settings-check"><input id="native-disable-icon" type="checkbox"> Disable automatic project-root icon.png</label>
          <div class="project-settings-hint">Studio Name sets the install folder for exported games: Linux <code>~/&lt;Studio Name&gt;/&lt;name&gt;</code> and Windows <code>%USERPROFILE%\&lt;Studio Name&gt;\&lt;name&gt;</code>. Android icons are converted to mipmap sizes 48/72/96/144/192 px, Windows to 16/32/48/256 px, and Linux to Wayland ARGB sizes 16–256 px. Enter a project-relative PNG path to override the root icon.</div>
        </section>
        <div class="project-settings-status" role="status">Loading…</div>
      </div>
      <footer class="modal-footer"><button class="modal-btn" data-action="cancel">Cancel</button><button class="modal-btn primary" data-action="save" disabled>Save Settings</button></footer>
    </section>`;
    document.body.appendChild(overlay);
    const $ = (selector) => overlay.querySelector(selector);
    const input = $('#build-excludes');
    const status = $('.project-settings-status'), save = $('[data-action="save"]');
    const fields = {
      studioName: $('#native-studio-name'),
      title: $('#native-title'),
      appId: $('#native-app-id'),
      versionName: $('#native-version-name'),
      versionCode: $('#native-version-code'),
      width: $('#native-width'),
      height: $('#native-height'),
      orientation: $('#native-orientation'),
      icon: $('#native-icon'),
      disableIcon: $('#native-disable-icon'),
    };
    const before = document.activeElement;
    $('.project-settings-path').textContent = project || 'No project open';
    function close() { overlay.remove(); before?.focus(); }
    function show(message, error = false) { status.textContent = message; status.classList.toggle('error', error); }
    function syncIconInput() {
      if (fields.disableIcon.checked) {
        fields.icon.value = '';
        fields.icon.disabled = true;
      } else {
        fields.icon.disabled = false;
      }
    }
    fields.disableIcon.onchange = syncIconInput;
    function exclusions() { return input.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean); }
    function nativePayload() {
      const native = {};
      for (const [key, element] of Object.entries(fields)) {
        if (key === 'disableIcon') continue;
        const value = element.value.trim();
        if (value !== '') native[key] = value;
      }
      if (fields.disableIcon.checked) native.icon = '';
      return native;
    }
    function applyNative(native) {
      const settings = native && typeof native === 'object' ? native : {};
      for (const [key, element] of Object.entries(fields)) {
        if (key === 'disableIcon') continue;
        const value = settings[key];
        element.value = value === undefined || value === null ? '' : String(value);
      }
      fields.disableIcon.checked = settings.icon === '';
      syncIconInput();
    }
    async function submit() {
      save.disabled = true; show('Saving…');
      try {
        const data = await request('/api/project/build-config', { project, exclude: exclusions(), native: nativePayload() });
        if (!overlay.isConnected) return;
        input.value = data.config.exclude.join('\n');
        applyNative(data.config.native);
        show('Saved to .tmeconfig.');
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
        return show('Open a project before editing project settings.');
      }
      try {
        const data = await request('/api/project/build-config?project=' + encodeURIComponent(project));
        if (!overlay.isConnected) return;
        input.value = data.config.exclude.join('\n');
        applyNative(data.config.native);
        save.disabled = false;
        show(data.warning || 'Stored in .tmeconfig.', !!data.warning);
        input.focus();
      } catch (error) { if (overlay.isConnected) show(error.message, true); }
    })();
  }
  window.TmgProjectSettings = { open };
})();
