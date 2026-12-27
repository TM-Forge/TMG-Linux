// Owner: Time And Time Studio
(function () {
  'use strict';
  function tr(key, fallback) {
    const i18n = window.TmgI18n;
    return i18n ? i18n.t(key, fallback) : fallback;
  }
  async function request(url, body, method) {
    const options = {};
    if (body !== undefined) {
      options.method = method || 'POST';
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(body);
    } else if (method) {
      options.method = method;
    }
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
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
          <div class="project-settings-hint">${tr('projectSettings.androidSigningHint', 'Configure the self-signed X.509 certificate and RSA key used to sign APK exports (APK Signature Scheme v2). Uses Node.js crypto only — no Java, keytool or apksigner is required, so no Java runtime is bundled. Back up the key folder: losing it prevents updating installed apps.')}</div>
          <div class="project-settings-hint">${tr('projectSettings.androidDetailsHint', 'Certificate details: leave Common Name empty to use TMR <App ID>. Key size, validity and serial are stored inside the generated certificate.')}</div>
          <div class="project-settings-grid android-key-grid">
            <label for="android-key-cn">${tr('projectSettings.androidCommonName', 'Common Name (CN)')}<input id="android-key-cn" type="text" spellcheck="false" placeholder="TMR com.example.mygame"></label>
            <label for="android-key-o">${tr('projectSettings.androidOrganization', 'Organization (O)')}<input id="android-key-o" type="text" spellcheck="false"></label>
            <label for="android-key-ou">${tr('projectSettings.androidOrgUnit', 'Organizational Unit (OU)')}<input id="android-key-ou" type="text" spellcheck="false"></label>
            <label for="android-key-l">${tr('projectSettings.androidLocality', 'Locality / City (L)')}<input id="android-key-l" type="text" spellcheck="false"></label>
            <label for="android-key-st">${tr('projectSettings.androidState', 'State / Province (ST)')}<input id="android-key-st" type="text" spellcheck="false"></label>
            <label for="android-key-c">${tr('projectSettings.androidCountry', 'Country code (C)')}<input id="android-key-c" type="text" maxlength="2" spellcheck="false" placeholder="TH"></label>
            <label for="android-key-email">${tr('projectSettings.androidEmail', 'Email')}<input id="android-key-email" type="email" spellcheck="false"></label>
            <label for="android-key-size">${tr('projectSettings.androidKeySize', 'RSA key size')}<select id="android-key-size"><option value="2048">2048-bit</option><option value="3072">3072-bit</option><option value="4096">4096-bit</option></select></label>
            <label for="android-key-validity">${tr('projectSettings.androidValidity', 'Validity (days)')}<input id="android-key-validity" type="number" min="1" max="36500" step="1" value="3650"></label>
            <label for="android-key-serial">${tr('projectSettings.androidSerial', 'Serial (hex, optional)')}<input id="android-key-serial" type="text" spellcheck="false" placeholder="auto"></label>
          </div>
          <div class="android-signing-actions">
            <button type="button" class="modal-btn" id="android-create-key">${tr('projectSettings.androidCreateKey', 'Create / verify signing key')}</button>
            <button type="button" class="modal-btn danger" id="android-delete-key">${tr('projectSettings.androidDeleteKey', 'Delete signing key')}</button>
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
    const androidDeleteBtn = $('#android-delete-key');
    const androidPaths = $('#android-key-paths');
    const androidResult = $('#android-key-result');
    const androidDetailFields = {
      commonName: $('#android-key-cn'),
      organizationName: $('#android-key-o'),
      organizationalUnit: $('#android-key-ou'),
      localityName: $('#android-key-l'),
      stateOrProvinceName: $('#android-key-st'),
      countryName: $('#android-key-c'),
      emailAddress: $('#android-key-email'),
      keySize: $('#android-key-size'),
      validityDays: $('#android-key-validity'),
      serial: $('#android-key-serial'),
    };
    let androidBusy = false;
    let androidReady = false;
    let androidFormTouched = false;
    let androidDeleteArmed = false;
    let androidDeleteTimer = 0;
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
    function resetAndroidDelete() {
      if (androidDeleteTimer) { clearTimeout(androidDeleteTimer); androidDeleteTimer = 0; }
      if (!androidDeleteArmed) return;
      androidDeleteArmed = false;
      androidDeleteBtn.textContent = tr('projectSettings.androidDeleteKey', 'Delete signing key');
    }
    function syncAndroidButtons() {
      const disabled = androidBusy || !project;
      androidBtn.disabled = disabled;
      androidDeleteBtn.disabled = disabled || !androidReady;
      if (androidDeleteBtn.disabled) resetAndroidDelete();
    }
    function showAndroidKey(data) {
      if (!data) {
        androidPaths.hidden = true;
        androidPaths.textContent = '';
        androidReady = false;
        syncAndroidButtons();
        return;
      }
      androidReady = !!data.ready;
      const lines = [
        ['App ID', data.appId],
        ['Key folder', data.keyDir],
        ['Private key', data.keyPath],
        ['Certificate', data.certPath],
        ['Certificate DER', data.certDerPath],
        ['SHA-256', data.fingerprint || '—'],
      ];
      if (data.details) {
        lines.push(
          ['Subject', data.details.subject || '—'],
          ['RSA key size', data.details.keySize ? data.details.keySize + ' bits' : '—'],
          ['Validity', data.details.validityDays ? data.details.validityDays + ' days' : '—'],
          ['Serial', data.details.serial || '—'],
          ['Valid from', data.details.validFrom || '—'],
          ['Valid to', data.details.validTo || '—']
        );
      }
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
      syncAndroidButtons();
    }
    function fillAndroidForm(details) {
      if (!details) return;
      for (const [name, element] of Object.entries(androidDetailFields)) {
        if (!element) continue;
        const value = details[name];
        if (value !== undefined && value !== null) element.value = String(value);
      }
    }
    function androidDetailsPayload() {
      const payload = {};
      for (const [name, element] of Object.entries(androidDetailFields)) {
        if (!element) continue;
        const raw = String(element.value || '').trim();
        if (name === 'keySize') payload[name] = Number(raw) || undefined;
        else if (name === 'validityDays') payload[name] = raw === '' ? '' : Number(raw);
        else payload[name] = raw;
      }
      return payload;
    }
    async function refreshAndroidKey() {
      if (!project) { showAndroidKey(null); return; }
      try {
        const appId = fields.appId.value.trim();
        const data = await request('/api/native/android-key?project=' + encodeURIComponent(project) + (appId ? '&appId=' + encodeURIComponent(appId) : ''));
        if (!overlay.isConnected) return;
        showAndroidKey(data);
        if (data.ready && data.details && !androidFormTouched) fillAndroidForm(data.details);
        if (androidDetailFields.commonName) androidDetailFields.commonName.placeholder = appId ? 'TMR ' + appId : 'TMR Android';
        showAndroidResult(data.ready
          ? tr('projectSettings.androidKeyReady', 'Signing key exists and is ready for APK signing.')
          : tr('projectSettings.androidKeyMissing', 'No signing key yet for this App ID. Create one before exporting an APK.'));
      } catch (error) {
        if (overlay.isConnected) { showAndroidKey(null); showAndroidResult(error.message, true); }
      }
    }
    androidBtn.onclick = async () => {
      if (!project) return showAndroidResult(tr('projectSettings.noProject', 'Open a project before editing project settings.'), true);
      androidBusy = true;
      resetAndroidDelete();
      syncAndroidButtons();
      showAndroidResult(tr('projectSettings.androidKeyCreating', 'Creating / checking signing key…'));
      try {
        const data = await request('/api/native/android-key', { project, appId: fields.appId.value.trim(), details: androidDetailsPayload() });
        if (!overlay.isConnected) return;
        showAndroidKey(data);
        showAndroidResult(data.generated
          ? tr('projectSettings.androidKeyGenerated', 'Created a new signing key and certificate.')
          : tr('projectSettings.androidKeyExisting', 'Signing key already exists — ready for APK signing. Delete it first to create a new key with different details.'));
      } catch (error) {
        if (overlay.isConnected) { showAndroidKey(null); showAndroidResult(error.message, true); }
      } finally {
        androidBusy = false;
        if (overlay.isConnected) syncAndroidButtons();
      }
    };
    androidDeleteBtn.onclick = async () => {
      if (!project || androidBusy || !androidReady) return;
      if (!androidDeleteArmed) {
        androidDeleteArmed = true;
        androidDeleteBtn.textContent = tr('projectSettings.androidDeleteConfirm', 'Confirm delete (click again)');
        showAndroidResult(tr('projectSettings.androidDeletePrompt', 'Click Delete again to remove the private key, certificate and DER files. This cannot be undone.'));
        if (androidDeleteTimer) clearTimeout(androidDeleteTimer);
        androidDeleteTimer = setTimeout(() => { if (overlay.isConnected) resetAndroidDelete(); }, 5000);
        return;
      }
      resetAndroidDelete();
      androidBusy = true;
      syncAndroidButtons();
      showAndroidResult(tr('projectSettings.androidDeleting', 'Deleting signing key…'));
      try {
        const data = await request('/api/native/android-key', { project, appId: fields.appId.value.trim() }, 'DELETE');
        if (!overlay.isConnected) return;
        showAndroidKey(data);
        showAndroidResult(data.deleted
          ? tr('projectSettings.androidDeleted', 'Deleted signing key, certificate and DER files. Set the details and click Create to generate a new key.')
          : tr('projectSettings.androidDeleteMissing', 'No signing key files were found to delete.'));
      } catch (error) {
        if (overlay.isConnected) showAndroidResult(tr('projectSettings.androidDeleteFailed', 'Delete failed: {message}', { message: error.message }), true);
      } finally {
        androidBusy = false;
        if (overlay.isConnected) syncAndroidButtons();
      }
    };
    for (const element of Object.values(androidDetailFields)) {
      if (!element) continue;
      element.addEventListener('input', () => { androidFormTouched = true; });
      element.addEventListener('change', () => { androidFormTouched = true; });
    }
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
