// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const SyntaxHighlight = (() => {
  const TSL_KEYWORDS = new Set([
    'set', 'if', 'else', 'for', 'in', 'while', 'function', 'public',
    'return', 'break', 'continue', 'pass', 'true', 'false', 'null',
    'and', 'or', 'not'
  ]);
  const TSL_BUILTINS = new Set([
    'print', 'range', 'append', 'length', 'keys', 'values',
    'abs', 'sqrt', 'pow', 'floor', 'ceil', 'round',
    'min', 'max', 'sin', 'cos', 'tan', 'log', 'exp',
    'random', 'PI'
  ]);

  function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function langFromPath(p) {
    if (!p) return 'plain';
    const name = p.split('/').pop().toLowerCase();
    return name.endsWith('.tsl') ? 'tsl' : 'plain';
  }

  /* ---------------- TSL (only .tsl files) ---------------- */

  function highlightTSL(code) {
    const lines = code.split('\n');
    return lines.map(highlightTSLLine).join('\n');
  }

  function highlightTSLLine(line) {
    let result = '';
    let i = 0;
    while (i < line.length) {
      const ch = line[i];

      if (ch === '#') {
        result += '<span class="hl-comment">' + escapeHtml(line.slice(i)) + '</span>';
        break;
      }

      if (ch === '"' || ch === "'") {
        const quote = ch;
        let j = i + 1;
        while (j < line.length && line[j] !== quote) {
          if (line[j] === '\\') j++;
          j++;
        }
        j = Math.min(j + 1, line.length);
        result += '<span class="hl-string">' + escapeHtml(line.slice(i, j)) + '</span>';
        i = j;
        continue;
      }

      if (/[0-9]/.test(ch)) {
        let j = i;
        while (j < line.length && /[0-9.]/.test(line[j])) j++;
        result += '<span class="hl-number">' + escapeHtml(line.slice(i, j)) + '</span>';
        i = j;
        continue;
      }

      if (/[a-zA-Z_]/.test(ch)) {
        let j = i;
        while (j < line.length && /[a-zA-Z0-9_]/.test(line[j])) j++;
        const word = line.slice(i, j);

        if (TSL_KEYWORDS.has(word)) {
          result += '<span class="hl-keyword">' + escapeHtml(word) + '</span>';
        } else if (TSL_BUILTINS.has(word)) {
          result += '<span class="hl-builtin">' + escapeHtml(word) + '</span>';
        } else if (j < line.length && line[j] === '(') {
          result += '<span class="hl-function">' + escapeHtml(word) + '</span>';
        } else {
          result += '<span class="hl-ident">' + escapeHtml(word) + '</span>';
        }
        i = j;
        continue;
      }

      if (ch === '<' || ch === '>') {
        result += '<span class="hl-bracket">' + escapeHtml(ch) + '</span>';
        i++;
        continue;
      }

      if ('=+-*/!&|?:'.includes(ch)) {
        let j = i;
        while (j < line.length && '=+-*/!&|?:'.includes(line[j])) j++;
        result += '<span class="hl-operator">' + escapeHtml(line.slice(i, j)) + '</span>';
        i = j;
        continue;
      }

      if (ch === '.') {
        result += '<span class="hl-operator">.</span>';
        i++;
        continue;
      }

      if (ch === '(' || ch === ')' || ch === '[' || ch === ']' || ch === '{' || ch === '}') {
        result += '<span class="hl-bracket">' + escapeHtml(ch) + '</span>';
        i++;
        continue;
      }

      result += escapeHtml(ch);
      i++;
    }
    return result;
  }

  function highlightPlain(code) {
    return escapeHtml(code);
  }

  function highlightByLang(code, lang) {
    if (lang === 'tsl') return highlightTSL(code);
    return highlightPlain(code);
  }

  function detectLang() {
    try {
      const f = window.editor && window.editor.currentFile;
      if (!f) return 'plain';
      return langFromPath(f);
    } catch (e) {
      return 'plain';
    }
  }

  function init(textarea, overlay) {
    let forcedLang = null;
    function syncScroll() {
      overlay.scrollTop = textarea.scrollTop;
      overlay.scrollLeft = textarea.scrollLeft;
    }
    function update() {
      const lang = forcedLang || detectLang();
      overlay.innerHTML = highlightByLang(textarea.value, lang) + '\n';
      // Replacing the text content can reset the layer's scroll offset;
      // mirror the textarea again so highlighted glyphs stay under the caret.
      syncScroll();
    }
    textarea.addEventListener('input', update);
    textarea.addEventListener('scroll', syncScroll);
    update();
    return {
      update,
      setLanguage: (l) => { forcedLang = l; update(); },
      getLanguage: () => forcedLang || detectLang()
    };
  }

  return { init, highlight: highlightByLang, highlightByLang, langFromPath };
})();

const TSLHighlight = SyntaxHighlight;
