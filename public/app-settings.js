// Owner: Time And Time Studio
// TMG application settings (currently: display language). Language files are
// discovered automatically from public/lang/tmg.<code>.
(function () {
  'use strict';

  function tr(key, fallback, vars) {
    const i18n = window.TmgI18n;
    if (!i18n) return fallback;
    return vars && i18n.format ? i18n.format(key, vars, fallback) : i18n.t(key, fallback);
  }

  async function fetchLanguages() {
    const response = await fetch('/api/languages', { cache: 'no-store' });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !Array.isArray(data.languages)) throw new Error((data && data.error) || 'Could not load languages.');
    return data.languages;
  }

  function open() {
    if (document.getElementById('app-settings')) return;
    const i18n = window.TmgI18n;
    const overlay = document.createElement('div');
    overlay.id = 'app-settings';
    overlay.className = 'modal-overlay solid';
    overlay.innerHTML = `<section class="modal project-settings-modal app-settings-modal" role="dialog" aria-modal="true" aria-labelledby="app-settings-title">
      <header class="modal-header"><span class="modal-title" id="app-settings-title" data-i18n="settings.title">${tr('settings.title', 'TMG Settings')}</span><button class="modal-close" aria-label="Close">&times;</button></header>
      <div class="modal-body">
        <section class="project-settings-section">
          <h3 data-i18n="settings.language">${tr('settings.language', 'Display language')}</h3>
          <label for="tmg-language-select" data-i18n="settings.language">${tr('settings.language', 'Display language')}</label>
          <select id="tmg-language-select" class="tmg-language-select" aria-label="Display language"></select>
          <div class="project-settings-hint" data-i18n="settings.languageHint">${tr('settings.languageHint', 'Language files are detected automatically from public/lang/tmg.<code> (for example tmg.en, tmg.th).')}</div>
        </section>
        <div class="project-settings-status" role="status"></div>
      </div>
      <footer class="modal-footer"><button class="modal-btn primary" data-action="close" data-i18n="settings.close">${tr('settings.close', 'Close')}</button></footer>
    </section>`;
    document.body.appendChild(overlay);

    const select = overlay.querySelector('#tmg-language-select');
    const status = overlay.querySelector('.project-settings-status');
    const closeBtn = overlay.querySelector('.modal-close');
    const footerClose = overlay.querySelector('[data-action="close"]');
    const before = document.activeElement;

    function setStatus(text, error = false) {
      status.textContent = text || '';
      status.classList.toggle('error', !!error);
    }
    function close() {
      overlay.remove();
      document.removeEventListener('keydown', onKeyDown, true);
      before?.focus?.();
    }
    function onKeyDown(event) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    }
    function populate(languages, selected) {
      select.replaceChildren();
      for (const language of languages) {
        const option = document.createElement('option');
        option.value = language.code;
        option.textContent = `${language.name} (${language.code})`;
        option.selected = language.code === selected;
        select.appendChild(option);
      }
      if (!languages.length) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = tr('settings.noLanguages', 'No language files found.');
        select.appendChild(option);
        select.disabled = true;
      } else {
        select.disabled = false;
        if (!languages.some(language => language.code === selected)) select.value = languages[0].code;
      }
    }
    async function refresh() {
      try {
        setStatus('');
        const list = await fetchLanguages();
        if (!overlay.isConnected) return;
        const current = window.TmgI18n?.code || 'en';
        populate(list, current);
      } catch (error) {
        if (overlay.isConnected) setStatus(tr('settings.loadFailed', 'Could not load language settings.') + ' ' + error.message, true);
      }
    }
    select.addEventListener('change', async () => {
      const code = select.value;
      if (!code || !window.TmgI18n) return;
      select.disabled = true;
      try {
        await window.TmgI18n.setLanguage(code);
        if (!overlay.isConnected) return;
        window.TmgI18n.apply(overlay);
        setStatus(tr('settings.languageChanged', 'Language changed. The UI updates immediately.'));
      } catch (error) {
        if (overlay.isConnected) setStatus(error.message || 'Could not change language.', true);
      } finally {
        if (overlay.isConnected) select.disabled = false;
      }
    });
    closeBtn.addEventListener('click', close);
    footerClose.addEventListener('click', close);
    overlay.addEventListener('click', (event) => { if (event.target === overlay) close(); });
    document.addEventListener('keydown', onKeyDown, true);
    if (window.TmgI18n) window.TmgI18n.apply(overlay);
    refresh();
    select.focus();
  }

  window.TmgSettings = { open };
})();
