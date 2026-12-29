// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700
// TSL autocomplete for the code editor. Suggestions are rendered in a fixed
// popup positioned from a hidden textarea mirror (so wrapping, padding,
// scrolling and the actual font metrics all line up with the caret).

(function() {
  const autocompleteWidget = document.getElementById('autocomplete-widget');
  const autocompleteList = document.getElementById('autocomplete-list');
  let currentSuggestions = [];
  let selectedIndex = -1;
  let autocompleteTimeout = null;
  let requestVersion = 0;
  let isOpen = false;
  let lastApiLoadProject = undefined;
  let apiLoadPromise = null;

  const STATIC_SUGGESTIONS = [
    { label: 'function', kind: 'keyword', detail: 'keyword' },
    { label: 'if', kind: 'keyword', detail: 'keyword' },
    { label: 'else', kind: 'keyword', detail: 'keyword' },
    { label: 'for', kind: 'keyword', detail: 'keyword' },
    { label: 'while', kind: 'keyword', detail: 'keyword' },
    { label: 'in', kind: 'keyword', detail: 'keyword' },
    { label: 'set', kind: 'keyword', detail: 'keyword' },
    { label: 'return', kind: 'keyword', detail: 'keyword' },
    { label: 'break', kind: 'keyword', detail: 'keyword' },
    { label: 'continue', kind: 'keyword', detail: 'keyword' },
    { label: 'pass', kind: 'keyword', detail: 'keyword' },
    { label: 'public', kind: 'keyword', detail: 'keyword' },
    { label: 'true', kind: 'keyword', detail: 'keyword' },
    { label: 'false', kind: 'keyword', detail: 'keyword' },
    { label: 'null', kind: 'keyword', detail: 'keyword' },
    { label: 'and', kind: 'keyword', detail: 'keyword' },
    { label: 'or', kind: 'keyword', detail: 'keyword' },
    { label: 'not', kind: 'keyword', detail: 'keyword' },
  ];

  function isCurrentFileTsl() {
    if (window.editor && window.editor.currentFile) {
      return window.editor.currentFile.endsWith('.tsl');
    }
    return false;
  }

  function getEditor() {
    return window.editor && window.editor.getEditor ? window.editor.getEditor() : document.getElementById('code-editor');
  }

  function setOpen(open) {
    isOpen = !!open;
    if (autocompleteWidget) {
      autocompleteWidget.style.display = isOpen ? 'block' : 'none';
      autocompleteWidget.classList.toggle('open', isOpen);
      autocompleteWidget.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    }
    if (!isOpen && typeof window.repositionSignatureHelp === 'function') {
      window.repositionSignatureHelp();
    }
  }

  function resetSuggestions() {
    currentSuggestions = [];
    selectedIndex = -1;
    if (autocompleteList) autocompleteList.replaceChildren();
    setOpen(false);
  }

  function hideAutocomplete() {
    if (autocompleteTimeout) { clearTimeout(autocompleteTimeout); autocompleteTimeout = null; }
    requestVersion++;
    resetSuggestions();
  }

  window.hideAutocomplete = hideAutocomplete;

  // Returns the caret's viewport coordinates. The mirror copies the textarea's
  // wrapping, font, padding and border so long wrapped lines and scrolled
  // editors place the popup on the exact line the user is typing on.
  function getCaretCoordinates(editor, position) {
    if (window.editor && typeof window.editor.getCaretCoordinates === 'function') {
      return window.editor.getCaretCoordinates(position);
    }
    const rect = editor.getBoundingClientRect();
    const style = getComputedStyle(editor);
    const mirror = document.createElement('div');
    mirror.style.position = 'fixed';
    mirror.style.visibility = 'hidden';
    mirror.style.top = '0';
    mirror.style.left = '-9999px';
    mirror.style.pointerEvents = 'none';
    mirror.style.whiteSpace = style.whiteSpace || 'pre';
    mirror.style.wordWrap = style.wordWrap || 'normal';
    mirror.style.overflowWrap = style.overflowWrap || 'normal';
    mirror.style.wordBreak = style.wordBreak || 'normal';
    mirror.style.boxSizing = style.boxSizing;
    mirror.style.width = style.width;
    mirror.style.height = 'auto';
    mirror.style.font = style.font;
    mirror.style.fontFamily = style.fontFamily;
    mirror.style.fontSize = style.fontSize;
    mirror.style.fontWeight = style.fontWeight;
    mirror.style.fontStyle = style.fontStyle;
    mirror.style.lineHeight = style.lineHeight;
    mirror.style.letterSpacing = style.letterSpacing;
    mirror.style.wordSpacing = style.wordSpacing;
    mirror.style.textIndent = style.textIndent;
    mirror.style.tabSize = style.tabSize;
    mirror.style.padding = style.padding;
    mirror.style.border = style.border;
    mirror.style.textTransform = style.textTransform;
    mirror.style.fontKerning = style.fontKerning;
    mirror.style.fontVariantLigatures = style.fontVariantLigatures;
    mirror.textContent = editor.value.substring(0, position);
    const marker = document.createElement('span');
    marker.textContent = '\u200b';
    mirror.appendChild(marker);
    document.body.appendChild(mirror);
    const left = marker.offsetLeft + editor.clientLeft - editor.scrollLeft;
    const top = marker.offsetTop + editor.clientTop - editor.scrollTop;
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4 || 20;
    document.body.removeChild(mirror);
    return { left: rect.left + left, top: rect.top + top, lineHeight };
  }

  function positionWidget(editor, position) {
    if (!autocompleteWidget) return;
    const coords = getCaretCoordinates(editor, position);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(650, Math.max(220, vw - 16));
    autocompleteWidget.style.width = width + 'px';
    const measuredHeight = Math.min(200, Math.max(30, currentSuggestions.length * 26 + 2));
    let left = coords.left;
    if (left + width > vw - 8) left = vw - width - 8;
    if (left < 8) left = 8;
    let top = coords.top + coords.lineHeight;
    if (top + measuredHeight > vh - 8) top = Math.max(8, coords.top - measuredHeight - 2);
    autocompleteWidget.style.left = Math.round(left) + 'px';
    autocompleteWidget.style.top = Math.round(top) + 'px';
    if (typeof window.repositionSignatureHelp === 'function') {
      window.repositionSignatureHelp();
    }
  }

  function isInComment(text) {
    const lineStart = text.lastIndexOf('\n') + 1;
    const line = text.slice(lineStart);
    let quote = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line.charAt(i);
      if (quote) {
        if (ch === '\\') { i++; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '#') return true;
    }
    return false;
  }

  // Autocomplete may only open where accepting a suggestion can actually edit
  // the buffer: TSL file, raw caret (no selection), not inside a comment, and
  // not in the middle of an existing identifier.
  function canAcceptAt(editor, position, text) {
    if (!editor || editor.disabled || !isCurrentFileTsl()) return false;
    if (editor.selectionStart !== editor.selectionEnd) return false;
    if (isInComment(text)) return false;
    const nextChar = editor.value.charAt(position);
    if (/[A-Za-z0-9_]/.test(nextChar)) return false;
    return true;
  }

  function showAutocompleteNow() {
    if (!isCurrentFileTsl()) { resetSuggestions(); return; }
    const editor = getEditor();
    if (!editor || editor.disabled) { resetSuggestions(); return; }
    const position = editor.selectionStart;
    const version = requestVersion;
    const text = editor.value.substring(0, position);
    if (!canAcceptAt(editor, position, text)) { resetSuggestions(); return; }
    const context = determineContext(text, position);
    let suggestions = generateSuggestions(context, text, position);
    if (context.type === 'string' && window.currentProjectPath) {
      suggestAssets(context.prefix || '').then(assetSuggestions => {
        if (version !== requestVersion) return;
        // If the caret moved or the context is no longer insertable while
        // the asset request was in flight, drop it.
        if (document.activeElement !== editor || editor.selectionStart !== position) return;
        const liveText = editor.value.substring(0, position);
        if (!canAcceptAt(editor, position, liveText)) { resetSuggestions(); return; }
        const liveContext = determineContext(liveText, position);
        if (liveContext.type !== 'string') { resetSuggestions(); return; }
        suggestions = suggestions.concat(assetSuggestions);
        presentSuggestions(editor, position, suggestions);
      }).catch(() => { resetSuggestions(); });
      return;
    }
    presentSuggestions(editor, position, suggestions);
  }

  function presentSuggestions(editor, position, suggestions) {
    const text = editor.value.substring(0, position);
    if (!canAcceptAt(editor, position, text)) {
      resetSuggestions();
      return;
    }
    // De-duplicate by label, preserving API/project entries over static ones.
    const seen = new Set();
    const unique = [];
    for (const suggestion of suggestions) {
      const key = String(suggestion.label || '').toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      unique.push(suggestion);
    }
    if (!unique.length) {
      resetSuggestions();
      return;
    }
    currentSuggestions = unique;
    selectedIndex = 0;
    renderAutocomplete(unique);
    setOpen(true);
    positionWidget(editor, position);
  }

  window.showAutocomplete = function(position) {
    if (!isCurrentFileTsl()) { hideAutocomplete(); return; }
    const editor = getEditor();
    if (!editor || editor.disabled) return;
    if (autocompleteTimeout) clearTimeout(autocompleteTimeout);
    const version = ++requestVersion;
    autocompleteTimeout = setTimeout(() => {
      autocompleteTimeout = null;
      if (version !== requestVersion) return;
      showAutocompleteNow();
    }, 90);
  };

  function determineContext(text, position) {
    const wordMatch = text.match(/([a-zA-Z_][a-zA-Z0-9_]*)$/);
    const currentWord = wordMatch ? wordMatch[1] : '';

    const objDotMatch = text.match(/([a-zA-Z_][a-zA-Z0-9_]*)\.([a-zA-Z0-9_]*)$/);
    if (objDotMatch) {
      return { type: 'member', objectName: objDotMatch[1], prefix: objDotMatch[2], currentWord: objDotMatch[2] };
    }

    const dotMatch = text.match(/\.([a-zA-Z0-9_]*)$/);
    if (dotMatch) {
      return { type: 'member', objectName: '', prefix: dotMatch[1], currentWord: dotMatch[1] };
    }

    const keywordContexts = [
      /(?:^|\s|;|\{|\(|,|\b)(set|function|public)\s+$/,
      /(?:^|\s|;|\{|\(|,|\b)for\s+\w+\s+in\s+$/,
      /(?:^|\s|;|\{|\(|,|\b)if\s+\(/,
      /(?:^|\s|;|\{|\(|,|\b)while\s+\(/
    ];

    for (const ctx of keywordContexts) {
      if (ctx.test(text)) {
        return { type: 'keyword', prefix: currentWord, currentWord: currentWord };
      }
    }

    const lineStart = text.lastIndexOf('\n') + 1;
    const lineText = text.substring(lineStart);
    const quoteChars = (lineText.match(/(^|[^\\])["']/g) || []).length;
    if (quoteChars % 2 === 1) {
      const strMatch = lineText.match(/["']([^"']*)$/);
      return { type: 'string', prefix: strMatch ? strMatch[1] : currentWord, currentWord: currentWord };
    }

    return { type: 'default', prefix: currentWord, currentWord: currentWord };
  }

  const RETURN_OBJECT_MEMBERS = {
    getcanvassize: [
      { label: 'width', kind: 'property', detail: 'number — Canvas width (px)' },
      { label: 'height', kind: 'property', detail: 'number — Canvas height (px)' },
    ],
    mouse: [
      { label: 'x', kind: 'property', detail: 'number — Mouse X position' },
      { label: 'y', kind: 'property', detail: 'number — Mouse Y position' },
      { label: 'down', kind: 'property', detail: 'boolean — Mouse button held' },
      { label: 'pressed', kind: 'property', detail: 'boolean — Mouse button pressed this frame' },
      { label: 'released', kind: 'property', detail: 'boolean — Mouse button released this frame' },
    ],
    createthread: [
      { label: 'id', kind: 'property', detail: 'number — Worker thread ID' },
      { label: 'isMain', kind: 'property', detail: 'boolean — False for worker thread' },
      { label: 'status', kind: 'property', detail: 'string — Thread status' },
    ],
  };

  function inferMembersForObject(objectName, fullText) {
    if (!objectName) return [];
    const escaped = objectName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const callRe = new RegExp(`(?:^|\\n)\\s*(?:set\\s+)?${escaped}\\s*=\\s*([a-zA-Z_][a-zA-Z0-9_]*)\\s*\\(`, 'g');
    let lastFn = null;
    let m;
    while ((m = callRe.exec(fullText)) !== null) lastFn = m[1].toLowerCase();
    if (lastFn && RETURN_OBJECT_MEMBERS[lastFn]) return RETURN_OBJECT_MEMBERS[lastFn];
    const objRe = new RegExp(`(?:^|\\n)\\s*(?:set\\s+)?${escaped}\\s*=\\s*\\{([^}]*)\\}`, 'g');
    let lastBody = null;
    while ((m = objRe.exec(fullText)) !== null) lastBody = m[1];
    if (lastBody) {
      const props = [];
      const keyRe = /([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g;
      while ((m = keyRe.exec(lastBody)) !== null) {
        props.push({ label: m[1], kind: 'property', detail: `property of ${objectName}` });
      }
      return props;
    }
    return [];
  }

  function generateSuggestions(context, text, position) {
    const prefix = context.prefix || '';

    if (context.type === 'string') return [];

    if (context.type === 'member') {
      const lowerPrefix = prefix.toLowerCase();
      const inferred = inferMembersForObject(context.objectName, text);
      if (inferred.length > 0) {
        return inferred.filter(m => String(m.label || '').toLowerCase().startsWith(lowerPrefix));
      }
      let members = [];
      if (window.tmeApiCompletionItems) members = members.concat(window.tmeApiCompletionItems);
      if (window.allProjectSymbols) members = members.concat(window.allProjectSymbols);
      return members.filter(m => {
        const label = String(m.label || '').toLowerCase();
        return label.startsWith(lowerPrefix) ||
          (label.charAt(0) === '.' && label.substring(1).startsWith(lowerPrefix));
      });
    }

    let suggestions = [];
    if (window.allProjectSymbols) suggestions = suggestions.concat(window.allProjectSymbols);
    if (window.tmeApiCompletionItems) suggestions = suggestions.concat(window.tmeApiCompletionItems);
    suggestions = suggestions.concat(STATIC_SUGGESTIONS);

    const lowerPrefix = prefix.toLowerCase();
    return suggestions.filter(s => {
      const label = String(s.label || '');
      return label.toLowerCase().startsWith(lowerPrefix);
    }).sort((a, b) => {
      const aExact = String(a.label || '').toLowerCase() === lowerPrefix ? 0 : 1;
      const bExact = String(b.label || '').toLowerCase() === lowerPrefix ? 0 : 1;
      return aExact - bExact;
    });
  }

  function suggestAssets(partial) {
    if (!window.currentProjectPath) return Promise.resolve([]);
    return fetch('/api/assets?project=' + encodeURIComponent(window.currentProjectPath) + '&partial=' + encodeURIComponent(partial))
      .then(r => r.json())
      .then(data => (data.assets || []).map(asset => ({
        label: asset.path,
        kind: 'file',
        detail: asset.ext + ' (' + (asset.size || 0) + ' bytes)',
        asset: true
      })))
      .catch(() => []);
  }

  function renderAutocomplete(suggestions) {
    let html = '';
    for (let i = 0; i < suggestions.length; i++) {
      const item = suggestions[i];
      const sig = item.signature || item.detail || '';
      html += '<div class="autocomplete-item' + (i === selectedIndex ? ' active' : '') + '" data-index="' + i + '" role="option" aria-selected="' + (i === selectedIndex ? 'true' : 'false') + '">' +
        '<span class="autocomplete-label">' + escapeHtml(item.label) + '</span>' +
        '<span class="autocomplete-detail">' + escapeHtml(sig) + '</span>' +
        '</div>';
    }
    autocompleteList.innerHTML = html;
    autocompleteList.querySelectorAll('.autocomplete-item').forEach((item, index) => {
      item.addEventListener('mousedown', event => event.preventDefault());
      item.addEventListener('click', event => {
        event.preventDefault();
        selectAutocompleteItem(index);
      });
    });
    const active = autocompleteList.querySelector('.autocomplete-item.active');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
  }

  function selectAutocompleteItem(index) {
    if (index < 0 || index >= currentSuggestions.length) return;
    const suggestion = currentSuggestions[index];
    const editor = getEditor();
    if (!editor) return;
    const position = editor.selectionStart;
    const text = editor.value.substring(0, position);
    if (!canAcceptAt(editor, position, text)) {
      hideAutocomplete();
      return;
    }
    const wordMatch = text.match(/([a-zA-Z_][a-zA-Z0-9_]*)$/);
    let wordStart = wordMatch ? position - wordMatch[1].length : position;

    let insertText = suggestion.label;
    if (insertText.startsWith('.') && editor.value.charAt(wordStart - 1) === '.') {
      insertText = insertText.slice(1);
    }
    const sigMatch = insertText.match(/^(\.?[a-zA-Z_][a-zA-Z0-9_]*)\(.*\)$/);
    if (sigMatch) insertText = sigMatch[1] + '(';
    const callable = suggestion.kind === 'function' ||
      (Array.isArray(suggestion.parameters) && suggestion.parameters.length > 0);
    if (callable && !insertText.endsWith('(') && editor.value.charAt(position) !== '(') {
      insertText += '(';
    }

    if (window.editor && window.editor.saveUndoState) window.editor.saveUndoState();
    editor.value = editor.value.substring(0, wordStart) + insertText + editor.value.substring(position);
    const caret = wordStart + insertText.length;
    editor.setSelectionRange(caret, caret);
    hideAutocomplete();
    editor.focus();
    if (window.editor && window.editor.notifyExternalEdit) window.editor.notifyExternalEdit();
    if (window.editor && window.editor.revealCursor) window.editor.revealCursor();
    if (insertText.endsWith('(') && typeof window.showSignatureHelp === 'function') {
      window.showSignatureHelp(caret);
    } else {
      document.dispatchEvent(new CustomEvent('tmg-editor-edit'));
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function moveSelection(delta) {
    if (!currentSuggestions.length) return;
    selectedIndex = Math.max(0, Math.min(currentSuggestions.length - 1, selectedIndex + delta));
    renderAutocomplete(currentSuggestions);
  }

  document.addEventListener('keydown', (event) => {
    if (!isOpen) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveSelection(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveSelection(-1);
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      if (selectedIndex >= 0) {
        event.preventDefault();
        event.stopPropagation();
        selectAutocompleteItem(selectedIndex);
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      hideAutocomplete();
    }
  }, true);

  document.addEventListener('mousedown', (event) => {
    if (!isOpen) return;
    if (autocompleteWidget && autocompleteWidget.contains(event.target)) return;
    if (event.target && event.target.id === 'code-editor') { hideAutocomplete(); return; }
    if (event.target && event.target.id === 'code-editor') return;
    hideAutocomplete();
  }, true);

  window.addEventListener('resize', hideAutocomplete);
  window.addEventListener('blur', hideAutocomplete);
  document.addEventListener('visibilitychange', () => { if (document.hidden) hideAutocomplete(); });

  const editor = getEditor();
  if (editor) {
    editor.addEventListener('input', () => {
      if (editor.composing) { hideAutocomplete(); return; }
      // Any edit invalidates the currently shown list immediately; a stale
      // popup must never accept a suggestion for the previous word/context.
      if (isOpen) resetSuggestions();
      const pos = editor.selectionStart;
      const char = editor.value[pos - 1];
      if (char && /[a-zA-Z0-9_.]/.test(char)) {
        showAutocomplete(pos);
      } else {
        hideAutocomplete();
      }
    });
    editor.addEventListener('click', () => {
      hideAutocomplete();
      const pos = editor.selectionStart;
      const before = editor.value.substring(0, pos);
      if (/[a-zA-Z_][a-zA-Z0-9_]*$/.test(before) || /\.$/.test(before)) showAutocomplete(pos);
    });
    editor.addEventListener('keyup', (event) => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) hideAutocomplete();
    });
    editor.addEventListener('scroll', () => {
      if (isOpen) positionWidget(editor, editor.selectionStart);
    });
    editor.addEventListener('blur', hideAutocomplete);
    editor.addEventListener('compositionstart', hideAutocomplete);
  }

  const projectSymbolsByFile = {};
  let symbolLoadTimer = null;

  function rebuildAllProjectSymbols() {
    const all = [];
    for (const file of Object.keys(projectSymbolsByFile)) all.push(...projectSymbolsByFile[file]);
    window.allProjectSymbols = all;
  }

  window.dropProjectSymbols = function(filePath) {
    if (filePath && projectSymbolsByFile[filePath]) {
      delete projectSymbolsByFile[filePath];
      rebuildAllProjectSymbols();
    }
  };

  window.clearProjectSymbols = function() {
    for (const file of Object.keys(projectSymbolsByFile)) delete projectSymbolsByFile[file];
    window.allProjectSymbols = [];
  };

  window.loadProjectSymbols = function(filename, source) {
    if (!filename || !window.currentProjectPath) return;
    if (symbolLoadTimer) clearTimeout(symbolLoadTimer);
    symbolLoadTimer = setTimeout(() => {
      fetch('/api/tsl/symbols', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: window.currentProjectPath, source: source || '', filename })
      })
        .then(r => r.json())
        .then(data => {
          const fresh = (data.symbols || []).map(sym => ({
            label: sym.name,
            kind: sym.type === 'function' ? 'function' : 'set',
            detail: sym.type === 'function'
              ? 'function(' + (sym.parameters || []).map(p => p.name).join(', ') + ')'
              : (sym.type || 'variable')
          }));
          projectSymbolsByFile[filename] = fresh;
          rebuildAllProjectSymbols();
        })
        .catch(e => console.error('Failed to load project symbols:', e));
    }, 250);
  };

  function loadTmeApiCompletion() {
    const project = window.currentProjectPath || '';
    if (apiLoadPromise && lastApiLoadProject === project) return apiLoadPromise;
    lastApiLoadProject = project;
    apiLoadPromise = fetch('/api/tme-api/completion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project, lang: (window.TmgI18n && window.TmgI18n.code) || 'en' })
    })
      .then(r => r.json())
      .then(data => {
        window.tmeApiCompletionItems = (data.items || []).map(item => ({
          label: item.label,
          kind: item.kind || 'function',
          detail: item.detail || '',
          signature: item.signature || '',
          description: item.description || '',
          returnDesc: item.returnDesc || '',
          parameters: Array.isArray(item.parameters) ? item.parameters : []
        }));
      })
      .catch(e => {
        apiLoadPromise = null;
        lastApiLoadProject = undefined;
        window.tmeApiCompletionItems = window.tmeApiCompletionItems || [];
        console.error('Failed to load TME API:', e);
      });
    return apiLoadPromise;
  }
  window.refreshAutocompleteApi = loadTmeApiCompletion;

  window.tmgAutocomplete = { determineContext, generateSuggestions, selectAutocompleteItem, isInComment };

  loadTmeApiCompletion();
  setInterval(() => {
    const project = window.currentProjectPath || '';
    if (project !== lastApiLoadProject || !apiLoadPromise) loadTmeApiCompletion();
  }, 500);
})();
