// Owner: Time And Time Studio
// TMG UI language loader. Language files live in public/lang/tmg.<code>
// (for example tmg.en, tmg.th) and are detected automatically by /api/languages.
(function () {
  'use strict';

  const DEFAULT_CODE = 'en';
  const state = {
    code: DEFAULT_CODE,
    locale: DEFAULT_CODE,
    languages: [],
    strings: {},
    fallback: {},
    dictionaries: new Map(),
  };
  let readyResolve;
  const ready = new Promise(resolve => { readyResolve = resolve; });
  let observer = null;
  let refreshTimer = null;

  function t(key, fallback) {
    if (!key) return fallback !== undefined ? fallback : '';
    if (Object.prototype.hasOwnProperty.call(state.strings, key)) return state.strings[key];
    if (Object.prototype.hasOwnProperty.call(state.fallback, key)) return state.fallback[key];
    return fallback !== undefined ? fallback : key;
  }

  function format(key, vars, fallback) {
    let text = t(key, fallback);
    if (vars && typeof vars === 'object') {
      text = String(text).replace(/\{(\w+)\}/g, (match, name) =>
        Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match);
    }
    return text;
  }

  function translateElement(el) {
    if (!el || el.nodeType !== 1) return;
    if (el.hasAttribute('data-i18n')) {
      const key = el.getAttribute('data-i18n');
      el.textContent = t(key, el.textContent);
    }
    if (el.hasAttribute('data-i18n-html')) {
      const key = el.getAttribute('data-i18n-html');
      el.innerHTML = t(key, el.innerHTML);
    }
    if (el.hasAttribute('data-i18n-placeholder')) {
      const key = el.getAttribute('data-i18n-placeholder');
      el.setAttribute('placeholder', t(key, el.getAttribute('placeholder') || ''));
    }
    if (el.hasAttribute('data-i18n-title')) {
      const key = el.getAttribute('data-i18n-title');
      el.setAttribute('title', t(key, el.getAttribute('title') || ''));
    }
    if (el.hasAttribute('data-i18n-aria-label')) {
      const key = el.getAttribute('data-i18n-aria-label');
      el.setAttribute('aria-label', t(key, el.getAttribute('aria-label') || ''));
    }
    if (el.hasAttribute('data-i18n-tip')) {
      const key = el.getAttribute('data-i18n-tip');
      el.setAttribute('data-tip', t(key, el.getAttribute('data-tip') || ''));
    }
  }

  function apply(root) {
    const base = root && root.nodeType === 1 ? root : document;
    if (base.nodeType === 1) translateElement(base);
    if (!base.querySelectorAll) return;
    base.querySelectorAll('[data-i18n], [data-i18n-html], [data-i18n-placeholder], [data-i18n-title], [data-i18n-aria-label], [data-i18n-tip]')
      .forEach(translateElement);
  }

  function observeDom() {
    if (observer || typeof MutationObserver === 'undefined' || !document.documentElement) return;
    observer = new MutationObserver(mutations => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes || []) {
          if (node.nodeType !== 1) continue;
          apply(node);
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  async function fetchJson(url) {
    const response = await fetch(url, { cache: 'no-store' });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error((data && data.error) || ('Request failed: ' + response.status));
    return data;
  }

  async function loadDictionary(code) {
    const normalized = String(code || DEFAULT_CODE).toLowerCase();
    if (state.dictionaries.has(normalized)) return state.dictionaries.get(normalized);
    const data = await fetchJson('/api/language/' + encodeURIComponent(normalized));
    const strings = data.strings && typeof data.strings === 'object' && !Array.isArray(data.strings) ? data.strings : {};
    const entry = { code: data.code || normalized, locale: data.locale || normalized, name: data.name || normalized, strings };
    state.dictionaries.set(normalized, entry);
    return entry;
  }

  async function refreshLanguages() {
    let data;
    try {
      data = await fetchJson('/api/languages');
    } catch (error) {
      console.warn('Could not list TMG languages:', error.message);
      return state.languages;
    }
    const list = Array.isArray(data.languages) ? data.languages.filter(item =>
      item && typeof item.code === 'string' && /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})?$/i.test(item.code)) : [];
    state.languages = list;
    // If the saved language was removed, fall back to the server default/en.
    if (state.languages.length && !state.languages.some(lang => lang.code === state.code)) {
      const fallbackCode = state.languages.some(lang => lang.code === (data.default || DEFAULT_CODE))
        ? (data.default || DEFAULT_CODE)
        : (state.languages.some(lang => lang.code === DEFAULT_CODE) ? DEFAULT_CODE : state.languages[0].code);
      await setLanguage(fallbackCode);
    }
    window.dispatchEvent(new CustomEvent('tmg-languages-change', { detail: { languages: state.languages } }));
    return state.languages;
  }

  async function setLanguage(code, options = {}) {
    const wanted = String(code || DEFAULT_CODE).toLowerCase();
    let fallback = state.fallback;
    if (!Object.keys(fallback).length) {
      try { fallback = (await loadDictionary(DEFAULT_CODE)).strings; } catch { fallback = {}; }
      state.fallback = fallback;
    }
    let entry;
    try {
      entry = await loadDictionary(wanted);
    } catch (error) {
      console.warn('Could not load language ' + wanted + ':', error.message);
      if (wanted !== DEFAULT_CODE) entry = await loadDictionary(DEFAULT_CODE);
      else entry = { code: DEFAULT_CODE, locale: DEFAULT_CODE, name: 'English', strings: {} };
    }
    state.code = entry.code;
    state.locale = entry.locale || entry.code;
    state.strings = entry.strings || {};
    if (!Object.keys(state.fallback).length) state.fallback = state.strings;
    document.documentElement.lang = state.locale || state.code;
    if (options.persist !== false) {
      try { window.TmgJsonState?.setItem('tmg-language', state.code); } catch (error) { /* state may be read-only in tests */ }
    }
    apply(document);
    window.dispatchEvent(new CustomEvent('tmg-language-change', { detail: { code: state.code, locale: state.locale, language: entry } }));
    return state.code;
  }

  async function init() {
    try {
      if (window.TmgJsonState && window.TmgJsonState.ready) await window.TmgJsonState.ready.catch(() => {});
    } catch {}
    try { await refreshLanguages(); } catch {}
    let saved = DEFAULT_CODE;
    try { saved = window.TmgJsonState?.getItem('tmg-language') || DEFAULT_CODE; } catch { saved = DEFAULT_CODE; }
    if (state.languages.length && !state.languages.some(lang => lang.code === saved)) saved = DEFAULT_CODE;
    await setLanguage(saved, { persist: false });
    observeDom();
    window.addEventListener('focus', () => { refreshLanguages().catch(() => {}); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshLanguages().catch(() => {}); });
    // Poll occasionally so a newly dropped public/lang/tmg.<code> file appears without a reload.
    clearInterval(refreshTimer);
    refreshTimer = setInterval(() => { if (!document.hidden) refreshLanguages().catch(() => {}); }, 5000);
    readyResolve(window.TmgI18n);
  }

  window.TmgI18n = {
    t,
    format,
    apply,
    setLanguage,
    refreshLanguages,
    translateElement,
    get code() { return state.code; },
    get locale() { return state.locale; },
    get languages() { return state.languages.slice(); },
    get strings() { return state.strings; },
    get ready() { return ready; },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { init().catch(error => { console.warn('TMG i18n init failed:', error); readyResolve(window.TmgI18n); }); }, { once: true });
  } else {
    init().catch(error => { console.warn('TMG i18n init failed:', error); readyResolve(window.TmgI18n); });
  }
})();
