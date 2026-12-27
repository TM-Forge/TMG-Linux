// Owner: Time And Time Studio
(function () {
  'use strict';
  function tr(key, fallback) {
    const i18n = window.TmgI18n;
    return i18n ? i18n.t(key, fallback) : fallback;
  }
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
      <header class="modal-header"><span class="modal-title" id="project-settings-title">${tr('projectSettings.title', 'Project Settings')}</span><button class="modal-close" aria-label="${tr('dialog.close', 'Close')}">×</button></header>
      <div class="modal-body">
        <div class="project-settings-path"></div>
        <p>${tr('projectSettings.intro', 'Settings are stored in <code>.tmeconfig</code> at the project root. Put <code>icon.png</code> in the project root to use it automatically for Android, Windows and Linux native exports.')}</p>
        <section class="project-settings-section">
          <h3>${tr('projectSettings.exclusions', 'Build exclusions')}</h3>
          <label for="build-excludes">${tr('projectSettings.excludedLabel', 'Excluded files and folders')}</label>
          <textarea id="build-excludes" spellcheck="false" placeholder="art/source&#10;notes.txt"></textarea>
          <div class="project-settings-hint">${tr('projectSettings.exclusionsHint', 'One project-relative path per line. Excluded files stay on disk but are skipped during build and native export.')}</div>
        </section>
        <section class="project-settings-section">
          <h3>${tr('projectSettings.nativeExport', 'Native export (TMR)')}</h3>
          <div class="project-settings-grid">
            <label for="native-studio-name">${tr('projectSettings.studioName', 'Studio Name')}<input id="native-studio-name" type="text" spellcheck="false" placeholder="Time And Time Studio"></label>
            <label for="native-title">${tr('projectSettings.titleField', 'Title')}<input id="native-title" type="text" spellcheck="false" placeholder="Project name"></label>
            <label for="native-app-id">${tr('projectSettings.appId', 'App ID')}<input id="native-app-id" type="text" spellcheck="false" placeholder="com.example.mygame"></label>
            <label for="native-version-name">${tr('projectSettings.versionName', 'Version name')}<input id="native-version-name" type="text" spellcheck="false" placeholder="1.0.0"></label>
            <label for="native-version-code">${tr('projectSettings.versionCode', 'Version code')}<input id="native-version-code" type="number" min="1" step="1" placeholder="1"></label>
            <label for="native-width">${tr('projectSettings.width', 'Width')}<input id="native-width" type="number" min="1" max="16384" step="1" placeholder="1280"></label>
            <label for="native-height">${tr('projectSettings.height', 'Height')}<input id="native-height" type="number" min="1" max="16384" step="1" placeholder="720"></label>
            <label for="native-orientation">${tr('projectSettings.orientation', 'Orientation')}<select id="native-orientation"><option value="">${tr('projectSettings.orientationDefault', 'default (landscape)')}</option><option value="landscape">landscape</option><option value="portrait">portrait</option></select></label>
            <label for="native-icon">${tr('projectSettings.iconPng', 'Icon PNG')}<input id="native-icon" type="text" spellcheck="false" placeholder="icon.png (auto from root)"></label>
          </div>
          <label class="project-settings-check"><input id="native-disable-icon" type="checkbox"> ${tr('projectSettings.disableIcon', 'Disable automatic project-root icon.png')}</label>
          <div class="project-settings-hint">${tr('projectSettings.hint', 'Studio Name sets the install folder for exported games: Linux <code>~/&lt;Studio Name&gt;/&lt;name&gt;</code> and Windows <code>%USERPROFILE%\\&lt;Studio Name&gt;\\&lt;name&gt;</code>. Android icons are converted to mipmap sizes 48/72/96/144/192 px, Windows to 16/32/48/256 px, and Linux to Wayland ARGB sizes 16–256 px. Enter a project-relative PNG path to override the root icon.')}</div>
        </section>
        <section class="project-settings-section" id="android-signing-section">
          <h3>${tr('projectSettings.androidSigning', 'Android signing key (APK)')}</h3>
          <div class="project-settings-hint">${tr('projectSettings.androidSigningHint', 'Create the RSA 2048 key and self-signed certificate used to sign APK exports (APK Signature Scheme v2). Uses Node.js crypto only — no Java, keytool or apksigner is required, so no Java runtime is bundled. Back up the key folder: losing it prevents updating installed apps.')}</div>
          <div class="android-signing-actions">
            <button type="button" class="modal-btn" id="android-create-key">${tr('projectSettings.androidCreateKey', 'Create / verify signing key')}</button>
          </div>
          <div id="android-key-paths" class="android-key-paths" hidden></div>
          <div id="android-key-result" class="project-settings-hint" role="status"></div>
        </section>
        <div class="project-settings-status" role="status">${tr('projectSettings.loading', 'Loading…')}</div>
      </div>
      <footer class="modal-footer"><button class="modal-btn" data-action="cancel">${tr('projectSettings.cancel', 'Cancel')}</button><button class="modal-btn primary" data-action="save" disabled>${tr('projectSettings.save', 'Save Settings')}</button></footer>
    </section>`;
    document.body.appendChild(overlay);
    const $ = (selector) => overlay.querySelector(selector);
    const input = $('#build-excludes');
    const status = $('.project-settings-status'), save = $('[data-action="save"]');
    const androidBtn = $('#android-create-key');
    const androidPaths = $('#android-key-paths');
    const androidResult = $('#android-key-result');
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
    function showAndroidResult(message, error = false) {
      androidResult.textContent = message || '';
      androidResult.classList.toggle('error', !!error);
    }
    function showAndroidKey(data) {
      if (!data) { androidPaths.hidden = true; androidPaths.textContent = ''; return; }
      const lines = [
        ['App ID', data.appId],
        ['Key folder', data.keyDir],
        ['Private key', data.keyPath],
        ['Certificate', data.certPath],
        ['Certificate DER', data.certDerPath],
        ['SHA-256', data.fingerprint || '—'],
      ];
      androidPaths.replaceChildren();
      for (const [label, value] of lines) {
        const row = document.createElement('div');
        const key = document.createElement('span');
        key.className = 'key-label';
        key.textContent = label + ': ';
        row.append(key, document.createTextNode(String(value || '')));
        androidPaths.appendChild(row);
      }
      androidPaths.hidden = false;
      androidPaths.dataset.ready = data.ready ? '1' : '0';
      androidPaths.dataset.fingerprint = data.fingerprint || '';
    }
    async function refreshAndroidKey() {
      if (!project) { showAndroidKey(null); return; }
      try {
        const appId = fields.appId.value.trim();
        const data = await request('/api/native/android-key?project=' + encodeURIComponent(project) + (appId ? '&appId=' + encodeURIComponent(appId) : ''));
        if (!overlay.isConnected) return;
        showAndroidKey(data);
        showAndroidResult(data.ready
          ? tr('projectSettings.androidKeyReady', 'Signing key exists and is ready for APK signing.')
          : tr('projectSettings.androidKeyMissing', 'No signing key yet for this App ID. Create one before exporting an APK.'));
      } catch (error) {
        if (overlay.isConnected) { showAndroidKey(null); showAndroidResult(error.message, true); }
      }
    }
    androidBtn.onclick = async () => {
      if (!project) return showAndroidResult(tr('projectSettings.noProject', 'Open a project before editing project settings.'), true);
      androidBtn.disabled = true;
      showAndroidResult(tr('projectSettings.androidKeyCreating', 'Creating / checking signing key…'));
      try {
        const data = await request('/api/native/android-key', { project, appId: fields.appId.value.trim() });
        if (!overlay.isConnected) return;
        showAndroidKey(data);
        showAndroidResult(data.generated
          ? tr('projectSettings.androidKeyGenerated', 'Created a new signing key and certificate.')
          : tr('projectSettings.androidKeyExisting', 'Signing key already exists — ready for APK signing.'));
      } catch (error) {
        if (overlay.isConnected) { showAndroidKey(null); showAndroidResult(error.message, true); }
      } finally {
        if (overlay.isConnected) androidBtn.disabled = false;
      }
    };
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
      save.disabled = true; show(tr('projectSettings.saving', 'Saving…'));
      try {
        const data = await request('/api/project/build-config', { project, exclude: exclusions(), native: nativePayload() });
        if (!overlay.isConnected) return;
        input.value = data.config.exclude.join('\n');
        applyNative(data.config.native);
        show(tr('projectSettings.saved', 'Saved to .tmeconfig.'));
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
        return show(tr('projectSettings.noProject', 'Open a project before editing project settings.'));
      }
      try {
        const data = await request('/api/project/build-config?project=' + encodeURIComponent(project));
        if (!overlay.isConnected) return;
        input.value = data.config.exclude.join('\n');
        applyNative(data.config.native);
        save.disabled = false;
        refreshAndroidKey();
        show(data.warning || 'Stored in .tmeconfig.', !!data.warning);
        input.focus();
      } catch (error) { if (overlay.isConnected) show(error.message, true); }
    })();
  }
  window.TmgProjectSettings = { open };
})();
