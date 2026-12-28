// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

(function() {
  const signatureWidget = document.getElementById('signature-widget');
  let currentSignatureData = null;
  let currentParamIndex = 0;
  let signatureTimeout = null;

  window.showSignatureHelp = function(position) {
    if (!window.editor || !window.editor.getEditor()) return;

    if (signatureTimeout) clearTimeout(signatureTimeout);
    signatureTimeout = setTimeout(() => {
      const editor = window.editor.getEditor();
      const source = editor.value;
      const text = source.substring(0, position);

      // Find the innermost call whose '(' has not yet been closed before the cursor.
      const callMatches = [...text.matchAll(/([a-zA-Z_][a-zA-Z0-9_.]*)\(/g)];
      if (callMatches.length === 0) {
        hideSignatureHelp();
        return;
      }
      let lastCall = null;
      for (let i = callMatches.length - 1; i >= 0; i--) {
        const m = callMatches[i];
        const openIndex = m.index + m[1].length + 1; // position of '('
        const argsText = text.substring(openIndex);
        let depth = 0;
        let closed = false;
        for (let j = 0; j < argsText.length; j++) {
          if (argsText[j] === '(') depth++;
          else if (argsText[j] === ')') {
            depth--;
            if (depth < 0) { closed = true; break; }
          }
        }
        if (!closed) { lastCall = { m, argsText }; break; }
      }
      if (!lastCall) {
        hideSignatureHelp();
        return;
      }
      const functionName = lastCall.m[1];
      const argsText = lastCall.argsText;

      // Count current parameter index (0-based = number of top-level commas)
      let paramIndex = 0;
      if (argsText) {
        let depth = 0;
        for (let i = 0; i < argsText.length; i++) {
          if (argsText[i] === '(') depth++;
          else if (argsText[i] === ')') depth--;
          else if (argsText[i] === ',' && depth === 0) {
            paramIndex++;
          }
        }
      }

      // Get signature from TME/TSL API
      if (window.currentProjectPath) {
        fetch('/api/tme-api/signature', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            project: window.currentProjectPath,
            functionName: functionName
          })
        })
          .then(r => {
            if (!r.ok) { hideSignatureHelp(); return null; }
            return r.json();
          })
          .then(data => {
            if (!data) return;
            if (data.signature || data.name) {
              currentSignatureData = data;
              currentParamIndex = paramIndex;
              renderSignature(data, paramIndex);
              showSignatureWidget(position);
            } else {
              hideSignatureHelp();
            }
          })
          .catch(e => {
            console.error('Failed to get signature:', e);
            hideSignatureHelp();
          });
      } else {
        hideSignatureHelp();
      }
    }, 200);
  };

  // API descriptions are English strings; accept { en } during migration.
  function fmtText(v) {
    if (v == null || v === '') return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'object') return v.en || '';
    return String(v);
  }

  function renderSignature(data, paramIndex) {
    if (!signatureWidget) return;

    let html = '';

    // Function name and opening parenthesis
    html += '<div class="signature-header">';
    html += '<span class="signature-name">' + escapeHtml(data.name || '') + '</span>';
    html += '<span class="signature-paren">(</span>';
    html += '</div>';

    // Parameters
    if (data.parameters && data.parameters.length > 0) {
      html += '<div class="signature-parameters">';
      for (let i = 0; i < data.parameters.length; i++) {
        const param = data.parameters[i];
        const isCurrent = i === paramIndex;
        const optional = !param.required ? '?' : '';
        const descText = fmtText(param.description);

        html += '<div class="signature-parameter' + (isCurrent ? ' current' : '') + '">';
        html += '<span class="signature-param-index">' + (i + 1) + '</span>';
        html += '<span class="signature-param-name">' + escapeHtml(param.name) + '</span>';
        html += '<span class="signature-param-type">' + escapeHtml(fmtText(param.type)) + '</span>';
        html += '<span class="signature-param-optional">' + optional + '</span>';
        if (descText) {
          html += '<span class="signature-param-desc">' + escapeHtml(descText) + '</span>';
        }
        html += '</div>';
      }
      html += '</div>';
    }

    // Closing parenthesis and return type
    html += '<div class="signature-footer">';
    html += '<span class="signature-paren">)</span>';
    const rtText = fmtText(data.returnType);
    if (rtText) {
      html += '<span class="signature-return">' + window.Icons.arrowRight + ' ' + escapeHtml(rtText) + '</span>';
    }
    html += '</div>';

    signatureWidget.innerHTML = html;
  }

  let signaturePosition = -1;

  function showSignatureWidget(position) {
    if (!signatureWidget) return;
    signaturePosition = position;
    signatureWidget.style.display = 'block';
    const editor = window.editor.getEditor();
    let coords;
    if (window.editor.getCaretCoordinates) {
      coords = window.editor.getCaretCoordinates(position);
    } else {
      const rect = editor.getBoundingClientRect();
      const style = getComputedStyle(editor);
      const line = editor.value.substring(0, position).split('\n').length;
      const col = position - editor.value.lastIndexOf('\n', position - 1);
      const lineHeight = parseFloat(style.lineHeight) || 22;
      coords = { left: rect.left + (parseFloat(style.paddingLeft) || 8) + col * 8, top: rect.top + (parseFloat(style.paddingTop) || 8) + (line - 1) * lineHeight - editor.scrollTop, lineHeight };
    }
    const w = signatureWidget.offsetWidth || 280;
    const h = signatureWidget.offsetHeight || 120;
    let left = Math.max(8, Math.min(coords.left, window.innerWidth - w - 8));
    let top = coords.top + coords.lineHeight + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, coords.top - h - 4);
    signatureWidget.style.left = Math.round(left) + 'px';
    signatureWidget.style.top = Math.round(top) + 'px';
  }

  function repositionSignatureWidget() {
    if (!signatureWidget || signatureWidget.style.display === 'none' || signaturePosition < 0) return;
    showSignatureWidget(signaturePosition);
  }

  function hideSignatureHelp() {
    if (signatureWidget) {
      signatureWidget.style.display = 'none';
    }
    signaturePosition = -1;
    currentSignatureData = null;
    currentParamIndex = 0;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Trigger signature help on input
  if (window.editor && window.editor.getEditor) {
    const editor = window.editor.getEditor();
    if (editor) {
      editor.addEventListener('scroll', repositionSignatureWidget);
      window.addEventListener('resize', repositionSignatureWidget);
      editor.addEventListener('input', () => {
        const pos = editor.selectionStart;
        const char = editor.value[pos - 1];
        if (char === '(') {
          window.showSignatureHelp(pos);
        } else {
          // Check if we're still inside a function call
          const text = editor.value.substring(0, pos);
          if (/\([a-zA-Z0-9_,\s]*$/.test(text)) {
            window.showSignatureHelp(pos);
          } else {
            hideSignatureHelp();
          }
        }
      });

      editor.addEventListener('click', () => {
        const pos = editor.selectionStart;
        const text = editor.value.substring(0, pos);
        if (/\([a-zA-Z0-9_,\s]*$/.test(text)) {
          window.showSignatureHelp(pos);
        }
      });

      editor.addEventListener('keyup', () => {
        const pos = editor.selectionStart;
        const text = editor.value.substring(0, pos);
        if (/\([a-zA-Z0-9_,\s]*$/.test(text)) {
          window.showSignatureHelp(pos);
        } else {
          hideSignatureHelp();
        }
      });
    }
  }
})();
