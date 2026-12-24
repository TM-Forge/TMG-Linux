// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

(function() {
  const autocompleteWidget = document.getElementById('autocomplete-widget');
  const autocompleteList = document.getElementById('autocomplete-list');
  let currentSuggestions = [];
  let selectedIndex = -1;
  let autocompleteTimeout = null;

  function isCurrentFileTsl() {
    if (window.editor && window.editor.currentFile) {
      return window.editor.currentFile.endsWith('.tsl');
    }
    return false;
  }

  window.showAutocomplete = async function(position) {
    if (!isCurrentFileTsl()) return;
    if (!window.editor || !window.editor.getEditor()) return;

    if (autocompleteTimeout) clearTimeout(autocompleteTimeout);
    autocompleteTimeout = setTimeout(async () => {
      const editor = window.editor.getEditor();
      const source = editor.value;
      const text = source.substring(0, position);

      const context = determineContext(text, position);
      let suggestions = generateSuggestions(context, text, position);

      if (context.type === 'string' && window.currentProjectPath) {
        const assetSuggestions = await suggestAssets(context.prefix || '');
        suggestions = suggestions.concat(assetSuggestions);
      }

      if (suggestions.length > 0) {
        currentSuggestions = suggestions;
        // First suggestion is selected as soon as the list appears
        selectedIndex = 0;
        renderAutocomplete(suggestions);
        showAutocompleteWidget(position);
      } else {
        hideAutocomplete();
      }
    }, 150);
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
    // Match `set a = getCanvasSize()` or `a = getCanvasSize()` (case-insensitive fn lookup)
    const callRe = new RegExp(`(?:^|\\n)\\s*(?:set\\s+)?${escaped}\\s*=\\s*([a-zA-Z_][a-zA-Z0-9_]*)\\s*\\(`, 'g');
    let lastFn = null;
    let m;
    while ((m = callRe.exec(fullText)) !== null) {
      lastFn = m[1].toLowerCase();
    }
    if (lastFn && RETURN_OBJECT_MEMBERS[lastFn]) {
      return RETURN_OBJECT_MEMBERS[lastFn];
    }
    // Also support object literals: `set a = { x: 1, y: 2 }`
    const objRe = new RegExp(`(?:^|\\n)\\s*(?:set\\s+)?${escaped}\\s*=\\s*\\{([^}]*)\\}`, 'g');
    let lastBody = null;
    while ((m = objRe.exec(fullText)) !== null) {
      lastBody = m[1];
    }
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
      if (window.tmeApiCompletionItems) {
        members = members.concat(window.tmeApiCompletionItems);
      }
      if (window.allProjectSymbols) {
        members = members.concat(window.allProjectSymbols);
      }
      return members.filter(m => {
        const label = String(m.label || '').toLowerCase();
        return label.startsWith(lowerPrefix) ||
          (label.charAt(0) === '.' && label.substring(1).startsWith(lowerPrefix));
      });
    }

    let suggestions = [];
    if (window.allProjectSymbols) {
      suggestions = suggestions.concat(window.allProjectSymbols);
    }
    if (window.currentProjectPath && window.tmeApiCompletionItems) {
      suggestions = suggestions.concat(window.tmeApiCompletionItems);
    }

    return suggestions.filter(s =>
      s.label.toLowerCase().startsWith(prefix.toLowerCase()) &&
      s.label.toLowerCase() !== prefix.toLowerCase()
    );
  }

  function suggestAssets(partial) {
    if (!window.currentProjectPath) return [];

    return new Promise((resolve) => {
      fetch('/api/assets?project=' + encodeURIComponent(window.currentProjectPath) + '&partial=' + encodeURIComponent(partial))
        .then(r => r.json())
        .then(data => {
          const assets = (data.assets || []).map(asset => ({
            label: asset.path,
            kind: 'file',
            detail: asset.ext + ' (' + (asset.size || 0) + ' bytes)',
            asset: true
          }));
          resolve(assets);
        })
        .catch(() => resolve([]));
    });
  }

  function renderAutocomplete(suggestions) {
    let html = '';
    for (let i = 0; i < suggestions.length; i++) {
      const item = suggestions[i];
      const sig = item.signature || item.detail || '';
      html += '<div class="autocomplete-item' + (i === selectedIndex ? ' active' : '') + '" data-index="' + i + '">' +
        '<span class="autocomplete-label">' + escapeHtml(item.label) + '</span>' +
        '<span class="autocomplete-detail">' + escapeHtml(sig) + '</span>' +
        '</div>';
    }
    autocompleteList.innerHTML = html;

    autocompleteList.querySelectorAll('.autocomplete-item').forEach((item, index) => {
      item.addEventListener('click', () => {
        selectAutocompleteItem(index);
      });
    });

    // Keep the highlighted row visible while arrowing through the list
    const active = autocompleteList.querySelector('.autocomplete-item.active');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
  }

  function getKindIcon(kind) {
    switch (kind) {
      case 'function': return 'Fn';
      case 'property': return 'P';
      default:         return 'Fn';
    }
  }

  function showAutocompleteWidget(position) {
    if (!autocompleteWidget) return;

    const editor = window.editor.getEditor();
    const rect = editor.getBoundingClientRect();
    const line = editor.value.substring(0, position).split('\n').length;
    const col = position - editor.value.lastIndexOf('\n', position - 1);

    const lineHeight = parseInt(getComputedStyle(editor).lineHeight) || 20;
    const charWidth = 9;

    let left = rect.left + col * charWidth;
    let top = rect.top + line * lineHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (left + 250 > vw) left = vw - 260;
    if (top + 200 > vh) top = rect.top + (line - 1) * lineHeight - 200;
    if (left < 0) left = 0;
    if (top < 0) top = 0;
    autocompleteWidget.style.left = left + 'px';
    autocompleteWidget.style.top = top + 'px';
    autocompleteWidget.style.display = 'block';
  }

  function hideAutocomplete() {
    if (autocompleteWidget) autocompleteWidget.style.display = 'none';
  }

  function selectAutocompleteItem(index) {
    if (index < 0 || index >= currentSuggestions.length) return;

    const suggestion = currentSuggestions[index];
    const editor = window.editor.getEditor();
    const position = editor.selectionStart;

    const text = editor.value.substring(0, position);
    const wordMatch = text.match(/([a-zA-Z_][a-zA-Z0-9_]*)$/);
    const wordStart = wordMatch ? position - wordMatch[1].length : position;

    let insertText = suggestion.label;
    if (insertText.startsWith('.') && editor.value.charAt(wordStart - 1) === '.') {
      insertText = insertText.slice(1);
    }
    const sigMatch = insertText.match(/^(\.?[a-zA-Z_][a-zA-Z0-9_]*)\(.*\)$/);
    if (sigMatch) {
      insertText = sigMatch[1] + '(';
    }

    editor.value = editor.value.substring(0, wordStart) + insertText + editor.value.substring(position);
    editor.setSelectionRange(wordStart + insertText.length, wordStart + insertText.length);

    hideAutocomplete();
    editor.focus();

    if (window.editor && window.editor.notifyExternalEdit) {
      window.editor.notifyExternalEdit();
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  document.addEventListener('keydown', (e) => {
    if (!autocompleteWidget || autocompleteWidget.style.display === 'none') return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIndex = Math.min(selectedIndex + 1, currentSuggestions.length - 1);
      renderAutocomplete(currentSuggestions);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIndex = Math.max(selectedIndex - 1, 0);
      renderAutocomplete(currentSuggestions);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      // Enter or Tab = accept the highlighted suggestion (first preselected)
      if (selectedIndex >= 0) {
        e.preventDefault();
        selectAutocompleteItem(selectedIndex);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      hideAutocomplete();
    }
  });

  if (window.editor && window.editor.getEditor) {
    const editor = window.editor.getEditor();
    if (editor) {
      editor.addEventListener('input', () => {
        const pos = editor.selectionStart;
        const char = editor.value[pos - 1];
        if (char && /[a-zA-Z_.]/.test(char)) {
          window.showAutocomplete(pos);
        } else {
          hideAutocomplete();
        }
      });

      editor.addEventListener('click', () => {
        const pos = editor.selectionStart;
        const char = editor.value[pos - 1];
        if (char && /[a-zA-Z_.]/.test(char)) {
          window.showAutocomplete(pos);
        }
      });

      editor.addEventListener('scroll', () => hideAutocomplete());
    }
  }

  const projectSymbolsByFile = {};
  let symbolLoadTimer = null;

  function rebuildAllProjectSymbols() {
    const all = [];
    for (const file of Object.keys(projectSymbolsByFile)) {
      all.push(...projectSymbolsByFile[file]);
    }
    window.allProjectSymbols = all;
  }

  window.dropProjectSymbols = function(filePath) {
    if (filePath && projectSymbolsByFile[filePath]) {
      delete projectSymbolsByFile[filePath];
      rebuildAllProjectSymbols();
    }
  };

  window.clearProjectSymbols = function() {
    for (const file of Object.keys(projectSymbolsByFile)) {
      delete projectSymbolsByFile[file];
    }
    window.allProjectSymbols = [];
  };

  window.loadProjectSymbols = function(filename, source) {
    if (!filename) return;
    if (!window.currentProjectPath) return;
    if (symbolLoadTimer) clearTimeout(symbolLoadTimer);
    symbolLoadTimer = setTimeout(() => {
      fetch('/api/tsl/symbols', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: window.currentProjectPath,
          source: source || '',
          filename: filename
        })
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
    }, 300);
  };

  let lastProjectPath = null;
  setInterval(() => {
    if (window.currentProjectPath && window.currentProjectPath !== lastProjectPath) {
      lastProjectPath = window.currentProjectPath;
      loadTmeApiCompletion();
    }
  }, 2000);

  function loadTmeApiCompletion() {
    if (!window.currentProjectPath) return;

    fetch('/api/tme-api/completion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: window.currentProjectPath })
    })
      .then(r => r.json())
      .then(data => {
        window.tmeApiCompletionItems = (data.items || []).map(item => ({
          label: item.label,
          kind: item.kind || 'function',
          detail: item.detail || '',
          signature: item.signature || ''
        }));
      })
      .catch(e => console.error('Failed to load TME API:', e));
  }
})();
