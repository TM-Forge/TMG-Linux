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
    const overlay = document.createElement('div');
    overlay.id = 'app-settings';
    overlay.className = 'modal-overlay solid';
    overlay.innerHTML = `<section class="modal project-settings-modal app-settings-modal" role="dialog" aria-modal="true" aria-labelledby="app-settings-title">
      <header class="modal-header"><span class="modal-title" id="app-settings-title" data-i18n="settings.title">${tr('settings.title', 'TMG Settings')}</span><button class="modal-close" aria-label="${tr('dialog.close', 'Close')}">&times;</button></header>
      <div class="modal-body">
        <section class="project-settings-section">
          <h3 data-i18n="settings.language">${tr('settings.language', 'Display language')}</h3>
          <label id="tmg-language-label" for="tmg-language-select" data-i18n="settings.language">${tr('settings.language', 'Display language')}</label>
          <div class="custom-dropdown tmg-language-dropdown" id="tmg-language-dropdown">
            <button type="button" id="tmg-language-select" class="custom-dropdown-btn tmg-language-select" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="tmg-language-label">${tr('settings.languageLoading', 'Loading…')}</button>
            <div class="custom-dropdown-menu tmg-language-menu" id="tmg-language-menu" role="listbox" aria-labelledby="tmg-language-label"></div>
          </div>
          <div class="project-settings-hint" data-i18n="settings.languageHint">${tr('settings.languageHint', 'Language files are detected automatically from public/lang/tmg.<code> (for example tmg.en, tmg.th).')}</div>
        </section>
        <div class="project-settings-status" role="status"></div>
      </div>
      <footer class="modal-footer"><button class="modal-btn primary" data-action="close" data-i18n="settings.close">${tr('settings.close', 'Close')}</button></footer>
    </section>`;
    document.body.appendChild(overlay);

    const select = overlay.querySelector('#tmg-language-select');
    const menu = overlay.querySelector('#tmg-language-menu');
    const status = overlay.querySelector('.project-settings-status');
    const closeBtn = overlay.querySelector('.modal-close');
    const footerClose = overlay.querySelector('[data-action="close"]');
    const before = document.activeElement;
    let languages = [];
    let currentCode = window.TmgI18n?.code || 'en';
    let busy = false;

    function setStatus(text, error = false) {
      status.textContent = text || '';
      status.classList.toggle('error', !!error);
    }
    function close() {
      overlay.remove();
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('mousedown', onDocumentPointer, true);
      before?.focus?.();
    }
    function onDocumentPointer(event) {
      if (!overlay.isConnected) return;
      if (!overlay.querySelector('#tmg-language-dropdown').contains(event.target)) closeMenu();
    }
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (menu.classList.contains('open')) { closeMenu(); select.focus(); }
        else close();
      }
    }
    function closeMenu() {
      menu.classList.remove('open');
      select.setAttribute('aria-expanded', 'false');
    }
    function openMenu() {
      if (select.disabled) return;
      menu.classList.add('open');
      select.setAttribute('aria-expanded', 'true');
    }
    function labelFor(language) {
      return `${language.name} (${language.code})`;
    }
    function updateButton() {
      const selected = languages.find(item => item.code === currentCode) || languages[0];
      if (selected) select.textContent = labelFor(selected);
      menu.querySelectorAll('.custom-dropdown-item').forEach(item => {
        const active = item.dataset.value === (selected && selected.code);
        item.classList.toggle('active', active);
        item.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    }
    function populate(list, selected) {
      languages = list;
      currentCode = selected;
      menu.replaceChildren();
      for (const language of languages) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'custom-dropdown-item';
        item.dataset.value = language.code;
        item.setAttribute('role', 'option');
        item.textContent = labelFor(language);
        item.addEventListener('click', async () => {
          closeMenu();
          await choose(language.code);
        });
        menu.appendChild(item);
      }
      if (!languages.length) {
        select.textContent = tr('settings.noLanguages', 'No language files found.');
        select.disabled = true;
      } else {
        select.disabled = false;
        if (!languages.some(language => language.code === selected)) currentCode = languages[0].code;
        updateButton();
      }
    }
    async function choose(code) {
      if (!code || busy || !window.TmgI18n) return;
      busy = true;
      select.disabled = true;
      try {
        await window.TmgI18n.setLanguage(code);
        currentCode = window.TmgI18n.code;
        if (!overlay.isConnected) return;
        window.TmgI18n.apply(overlay);
        updateButton();
        setStatus(tr('settings.languageChanged', 'Language changed. The UI updates immediately.'));
      } catch (error) {
        if (overlay.isConnected) setStatus(error.message || 'Could not change language.', true);
      } finally {
        busy = false;
        if (overlay.isConnected) select.disabled = languages.length === 0;
      }
    }
    async function refresh() {
      try {
        setStatus('');
        const list = await fetchLanguages();
        if (!overlay.isConnected) return;
        populate(list, window.TmgI18n?.code || 'en');
      } catch (error) {
        if (overlay.isConnected) setStatus(tr('settings.loadFailed', 'Could not load language settings.') + ' ' + error.message, true);
      }
    }
    select.addEventListener('click', (event) => {
      event.stopPropagation();
      if (menu.classList.contains('open')) closeMenu(); else openMenu();
    });
    select.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        openMenu();
        const items = Array.from(menu.querySelectorAll('.custom-dropdown-item'));
        const activeIndex = Math.max(0, items.findIndex(item => item.classList.contains('active')));
        const next = event.key === 'ArrowDown' ? Math.min(items.length - 1, activeIndex + 1) : Math.max(0, activeIndex - 1);
        items[next]?.focus?.();
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (menu.classList.contains('open')) closeMenu(); else openMenu();
      }
    });
    menu.addEventListener('keydown', (event) => {
      const items = Array.from(menu.querySelectorAll('.custom-dropdown-item'));
      if (!items.length) return;
      const index = items.indexOf(document.activeElement);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const next = event.key === 'ArrowDown' ? Math.min(items.length - 1, index + 1) : Math.max(0, index - 1);
        items[next].focus();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
        select.focus();
      } else if (event.key === 'Tab') {
        closeMenu();
      }
    });
    window.addEventListener('tmg-language-change', () => {
      if (!overlay.isConnected) return;
      currentCode = window.TmgI18n?.code || currentCode;
      updateButton();
    });
    closeBtn.addEventListener('click', close);
    footerClose.addEventListener('click', close);
    overlay.addEventListener('click', (event) => { if (event.target === overlay) close(); });
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('mousedown', onDocumentPointer, true);
    if (window.TmgI18n) window.TmgI18n.apply(overlay);
    refresh();
    select.focus();
  }

  window.TmgSettings = { open };
})();
