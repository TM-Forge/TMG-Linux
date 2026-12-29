// Owner: Time And Time Studio
// Date: 2026-12-28
// Function signature / parameter hints for TSL calls. Parses the call around
// the caret (strings, comments, nested calls and brackets included) so the
// active parameter stays visible after the first argument is entered.

(function() {
  const signatureWidget = document.getElementById('signature-widget');
  let signatureTimeout = null;
  let signaturePosition = -1;
  let signatureVersion = 0;
  const fetchedSignatures = new Map();

  function editorElement() {
    if (window.editor && typeof window.editor.getEditor === 'function') return window.editor.getEditor();
    return document.getElementById('code-editor');
  }

  // Returns the innermost unclosed call around the end of `text`, with the
  // number of top-level commas already typed for that call.
  function findCallContext(text) {
    const stack = [];
    let quote = null;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quote) {
        if (ch === '\\') { i++; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '#') {
        while (i + 1 < text.length && text[i + 1] !== '\n') i++;
        continue;
      }
      if (ch === '/' && text[i + 1] === '/') {
        while (i + 1 < text.length && text[i + 1] !== '\n') i++;
        continue;
      }
      if (ch === '(') {
        let j = i - 1;
        while (j >= 0 && /\s/.test(text[j])) j--;
        const end = j + 1;
        while (j >= 0 && /[A-Za-z0-9_.]/.test(text[j])) j--;
        const name = text.slice(j + 1, end);
        stack.push({
          type: '(',
          name: /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(name) ? name : '',
          paramIndex: 0,
          openIndex: i
        });
        continue;
      }
      if (ch === '[' || ch === '{') {
        stack.push({ type: ch, name: '', paramIndex: 0, openIndex: i });
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '}') {
        const want = ch === ')' ? '(' : ch === ']' ? '[' : '{';
        for (let k = stack.length - 1; k >= 0; k--) {
          if (stack[k].type === want) { stack.length = k; break; }
        }
        continue;
      }
      if (ch === ',' && stack.length) {
        const top = stack[stack.length - 1];
        if (top.type === '(') top.paramIndex++;
      }
    }
    for (let k = stack.length - 1; k >= 0; k--) {
      if (stack[k].type === '(' && stack[k].name) {
        return { name: stack[k].name, paramIndex: stack[k].paramIndex, openIndex: stack[k].openIndex };
      }
    }
    return null;
  }

  function parseParametersFromSignature(signature) {
    const match = String(signature || '').match(/^[A-Za-z_][A-Za-z0-9_.]*\s*\((.*)\)\s*$/);
    if (!match || !match[1].trim()) return [];
    const params = [];
    let depth = 0, quote = null, current = '';
    for (const ch of match[1]) {
      if (quote) {
        current += ch;
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') depth--;
      if (ch === ',' && depth === 0) {
        params.push(current.trim());
        current = '';
      } else current += ch;
    }
    if (current.trim()) params.push(current.trim());
    return params.map((entry) => {
      const optional = /\?$/.test(entry);
      const cleaned = entry.replace(/\?$/, '');
      const colon = cleaned.indexOf(':');
      return {
        name: colon > 0 ? cleaned.slice(0, colon).trim() : cleaned.trim(),
        type: colon > 0 ? cleaned.slice(colon + 1).trim() : '',
        required: !optional,
        description: ''
      };
    }).filter(p => p.name);
  }

  function normalizeSignature(data) {
    if (!data || (!data.signature && !data.name)) return null;
    const parameters = Array.isArray(data.parameters) && data.parameters.length
      ? data.parameters
      : parseParametersFromSignature(data.signature);
    return {
      name: data.name || (data.signature || '').split('(')[0].trim(),
      signature: data.signature || '',
      parameters,
      description: data.description || '',
      returnDesc: data.returnDesc || data.returnType || ''
    };
  }

  function localSignature(name) {
    const items = (window.tmeApiCompletionItems || []).concat(window.allProjectSymbols || []);
    const lower = String(name).toLowerCase();
    let item = items.find(entry => String(entry.label || '') === name) ||
      items.find(entry => String(entry.label || '').toLowerCase() === lower);
    if (!item && name.includes('.')) item = items.find(entry => String(entry.label || '') === name);
    if (!item) return null;
    if (!item.signature && !(item.parameters && item.parameters.length) &&
        !(item.detail && String(item.detail).includes('('))) return null;
    return normalizeSignature({
      name: item.label,
      signature: item.signature || (item.detail && String(item.detail).includes('(') ? item.label + item.detail.replace(/^function/, '') : ''),
      parameters: item.parameters,
      description: item.description,
      returnDesc: item.returnDesc
    });
  }

  function fmtText(v) {
    if (v == null || v === '') return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'object') return v.en || '';
    return String(v);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderSignature(data, paramIndex) {
    if (!signatureWidget) return;
    const params = Array.isArray(data.parameters) ? data.parameters : [];
    const activeIndex = params.length ? Math.max(0, Math.min(params.length - 1, paramIndex)) : -1;
    const fullSignature = data.signature ||
      (data.name + '(' + params.map(p => p.name + (p.required === false ? '?' : '')).join(', ') + ')');

    let html = '';
    html += '<div class="signature-header"><code>' + escapeHtml(fullSignature) + '</code></div>';
    if (params.length > 0) {
      html += '<div class="signature-parameters">';
      for (let i = 0; i < params.length; i++) {
        const param = params[i];
        const isCurrent = i === activeIndex;
        const optional = param.required === false ? '?' : '';
        const descText = fmtText(param.description);
        const typeText = fmtText(param.type);
        html += '<div class="signature-parameter' + (isCurrent ? ' current' : '') + '" data-index="' + i + '">';
        html += '<span class="signature-param-index">' + (i + 1) + '</span>';
        html += '<span class="signature-param-name">' + escapeHtml(param.name) + escapeHtml(optional) + '</span>';
        if (typeText) html += '<span class="signature-param-type">' + escapeHtml(typeText) + '</span>';
        if (descText) html += '<span class="signature-param-desc">' + escapeHtml(descText) + '</span>';
        html += '</div>';
      }
      html += '</div>';
    } else {
      html += '<div class="signature-empty">No parameters</div>';
    }
    html += '<div class="signature-footer">';
    if (params.length) {
      html += '<span class="signature-param-count">Parameter ' + (activeIndex + 1) + ' of ' + params.length + '</span>';
    }
    const rtText = fmtText(data.returnDesc || data.returnType);
    if (rtText) {
      const arrow = window.Icons && window.Icons.arrowRight ? window.Icons.arrowRight : '→';
      html += '<span class="signature-return">' + arrow + ' ' + escapeHtml(rtText) + '</span>';
    }
    html += '</div>';
    signatureWidget.innerHTML = html;
  }

  function showSignatureWidget(position) {
    if (!signatureWidget) return;
    const editor = editorElement();
    if (!editor) return;
    signaturePosition = position;
    signatureWidget.style.display = 'block';
    let coords;
    if (window.editor && typeof window.editor.getCaretCoordinates === 'function') {
      coords = window.editor.getCaretCoordinates(position);
    } else {
      const rect = editor.getBoundingClientRect();
      const style = getComputedStyle(editor);
      const line = editor.value.substring(0, position).split('\n').length;
      const col = position - editor.value.lastIndexOf('\n', position - 1);
      const lineHeight = parseFloat(style.lineHeight) || 22;
      coords = {
        left: rect.left + (parseFloat(style.paddingLeft) || 8) + col * 8,
        top: rect.top + (parseFloat(style.paddingTop) || 8) + (line - 1) * lineHeight - editor.scrollTop,
        lineHeight
      };
    }
    const w = signatureWidget.offsetWidth || 360;
    const h = signatureWidget.offsetHeight || 120;
    const acWidget = document.getElementById('autocomplete-widget');
    const acOpen = acWidget && acWidget.style.display !== 'none';
    const acRect = acOpen ? acWidget.getBoundingClientRect() : null;
    const hasAc = acRect && acRect.width > 0 && acRect.height > 0;
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    let left = Math.max(8, Math.min(coords.left, vw - w - 8));
    let top = coords.top + coords.lineHeight + 4;
    if (hasAc) {
      const caretBottom = coords.top + coords.lineHeight + 4;
      const acAboveCaret = acRect.bottom <= coords.top + 2;
      if (acAboveCaret) {
        // Autocomplete sits above the caret: keep help below the caret if it
        // fits, otherwise stack it above autocomplete.
        if (top + h > vh - 8) top = Math.max(8, acRect.top - h - 4);
      } else {
        // Autocomplete sits below the caret: always stack help underneath it
        // so the two popups never cover each other.
        top = acRect.bottom + 4;
        if (top + h > vh - 8) {
          const aboveAc = acRect.top - h - 4;
          top = aboveAc >= 8 ? aboveAc : Math.max(8, vh - 8 - h);
        }
      }
      // Final overlap guard in case neither side had enough room.
      if (!(top + h <= acRect.top || top >= acRect.bottom)) {
        if (acRect.bottom + 4 + h <= vh - 8) top = acRect.bottom + 4;
        else if (acRect.top - h - 4 >= 8) top = acRect.top - h - 4;
        else if (caretBottom + h <= vh - 8 && caretBottom + h <= acRect.top) top = caretBottom;
      }
    } else {
      if (top + h > vh - 8) top = Math.max(8, coords.top - h - 4);
    }
    top = Math.max(8, Math.min(top, Math.max(8, vh - 8 - h)));
    signatureWidget.style.left = Math.round(left) + 'px';
    signatureWidget.style.top = Math.round(top) + 'px';
  }

  function hideSignatureHelp() {
    if (signatureTimeout) { clearTimeout(signatureTimeout); signatureTimeout = null; }
    signatureVersion++;
    if (signatureWidget) signatureWidget.style.display = 'none';
    signaturePosition = -1;
  }
  window.hideSignatureHelp = hideSignatureHelp;

  function renderAndShow(data, context, position) {
    currentData = data;
    currentContext = context;
    renderSignature(data, context.paramIndex);
    showSignatureWidget(position);
  }
  let currentData = null;
  let currentContext = null;

  function updateSignatureHelp(immediate) {
    if (signatureTimeout) { clearTimeout(signatureTimeout); signatureTimeout = null; }
    const run = () => {
      signatureTimeout = null;
      const editor = editorElement();
      if (!editor || editor.disabled) { hideSignatureHelp(); return; }
      const position = editor.selectionStart;
      const text = editor.value.substring(0, position);
      const context = findCallContext(text);
      if (!context) { hideSignatureHelp(); return; }
      const local = localSignature(context.name);
      const version = ++signatureVersion;
      if (local) {
        renderAndShow(local, context, position);
        return;
      }
      if (fetchedSignatures.has(context.name)) {
        const cached = fetchedSignatures.get(context.name);
        if (cached) renderAndShow(cached, context, position);
        else hideSignatureHelp();
        return;
      }
      fetch('/api/tme-api/signature', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: window.currentProjectPath || '', functionName: context.name })
      }).then(r => r.ok ? r.json() : null)
        .then(data => {
          const normalized = normalizeSignature(data);
          fetchedSignatures.set(context.name, normalized);
          if (version !== signatureVersion) return;
          if (!normalized) { hideSignatureHelp(); return; }
          const liveEditor = editorElement();
          if (!liveEditor || liveEditor.value.substring(0, liveEditor.selectionStart) !== text) return;
          renderAndShow(normalized, context, position);
        })
        .catch(() => {
          fetchedSignatures.set(context.name, null);
          if (version === signatureVersion) hideSignatureHelp();
        });
    };
    if (immediate) run();
    else signatureTimeout = setTimeout(run, 70);
  }

  window.showSignatureHelp = function(position) {
    const editor = editorElement();
    if (!editor) return;
    if (typeof position === 'number' && Number.isFinite(position)) {
      editor.setSelectionRange(position, position);
    }
    updateSignatureHelp(true);
  };
  window.updateSignatureHelp = updateSignatureHelp;
  window.findCallContext = findCallContext;

  function repositionSignatureWidget() {
    if (!signatureWidget || signatureWidget.style.display === 'none' || signaturePosition < 0) return;
    showSignatureWidget(signaturePosition);
  }

  const editor = editorElement();
  if (editor) {
    editor.addEventListener('scroll', repositionSignatureWidget);
    editor.addEventListener('input', () => updateSignatureHelp(false));
    editor.addEventListener('click', () => updateSignatureHelp(false));
    editor.addEventListener('keyup', () => updateSignatureHelp(false));
    editor.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hideSignatureHelp();
    });
    editor.addEventListener('blur', () => {
      // Keep the popup visible briefly for mouse use; hide after leaving editor.
      setTimeout(() => {
        const active = document.activeElement;
        if (active !== editor && !(signatureWidget && signatureWidget.contains(active))) {
          hideSignatureHelp();
        }
      }, 120);
    });
  }
  document.addEventListener('selectionchange', () => {
    const current = editorElement();
    if (current && document.activeElement === current) updateSignatureHelp(false);
  });
  document.addEventListener('tmg-editor-edit', () => updateSignatureHelp(true));
  window.addEventListener('resize', repositionSignatureWidget);
  window.repositionSignatureHelp = repositionSignatureWidget;
})();
