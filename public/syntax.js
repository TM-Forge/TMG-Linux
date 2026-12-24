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

  const JS_KEYWORDS = new Set([
    'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
    'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'function',
    'if', 'import', 'in', 'instanceof', 'new', 'return', 'super', 'switch',
    'this', 'throw', 'try', 'typeof', 'var', 'let', 'void', 'while', 'with',
    'yield', 'async', 'await', 'static', 'get', 'set', 'of', 'from', 'as'
  ]);
  const JS_GLOBALS = new Set([
    'console', 'window', 'document', 'localStorage', 'sessionStorage', 'Math',
    'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Promise',
    'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'fetch',
    'alert', 'confirm', 'prompt', 'location', 'navigator', 'history',
    'require', 'module', 'exports', 'process', 'globalThis', 'isNaN', 'parseInt', 'parseFloat'
  ]);
  const JS_BOOLEANS = new Set(['true', 'false', 'null', 'undefined', 'NaN']);

  function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function isWordChar(ch) {
    return /[a-zA-Z0-9_$]/.test(ch);
  }

  function langFromPath(p) {
    if (!p) return 'plain';
    const name = p.split('/').pop().toLowerCase();
    const dot = name.lastIndexOf('.');
    const ext = dot >= 0 ? name.slice(dot + 1) : '';
    if (ext === 'tsl') return 'tsl';
    if (ext === 'js' || ext === 'mjs' || ext === 'cjs') return 'js';
    if (ext === 'html' || ext === 'htm') return 'html';
    if (ext === 'css') return 'css';
    return 'plain';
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

  /* ---------------- JavaScript ---------------- */

  function highlightJS(code) {
    const lines = code.split('\n');
    const state = { blockComment: false, template: false };
    return lines.map(line => highlightJSLine(line, state)).join('\n');
  }

  function highlightJSFragment(code, state) {
    const st = state || { blockComment: false, template: false };
    const lines = code.split('\n');
    return lines.map(line => highlightJSLine(line, st)).join('\n');
  }

  function highlightJSLine(line, state) {
    let result = '';
    let i = 0;
    const n = line.length;

    if (state.blockComment) {
      const end = line.indexOf('*/');
      if (end === -1) {
        return '<span class="hl-comment">' + escapeHtml(line) + '</span>';
      }
      result += '<span class="hl-comment">' + escapeHtml(line.slice(0, end + 2)) + '</span>';
      i = end + 2;
      state.blockComment = false;
    }

    if (state.template) {
      const r = consumeTemplate(line, 0, state);
      result += r.html;
      i = r.index;
      if (i >= n) return result;
    }

    while (i < n) {
      const ch = line[i];
      const rest = line.slice(i);

      if (rest.startsWith('//')) {
        result += '<span class="hl-comment">' + escapeHtml(rest) + '</span>';
        break;
      }

      if (rest.startsWith('/*')) {
        const end = line.indexOf('*/', i + 2);
        if (end === -1) {
          result += '<span class="hl-comment">' + escapeHtml(rest) + '</span>';
          state.blockComment = true;
          break;
        }
        result += '<span class="hl-comment">' + escapeHtml(line.slice(i, end + 2)) + '</span>';
        i = end + 2;
        continue;
      }

      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < n && line[j] !== ch) {
          if (line[j] === '\\') j++;
          j++;
        }
        j = Math.min(j + 1, n);
        result += '<span class="hl-string">' + escapeHtml(line.slice(i, j)) + '</span>';
        i = j;
        continue;
      }

      if (ch === '`') {
        const r = consumeTemplate(line, i, state);
        result += r.html;
        i = r.index;
        continue;
      }

      if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < n && /[0-9]/.test(line[i + 1]))) {
        let j = i;
        if (ch === '0' && (line[j + 1] === 'x' || line[j + 1] === 'X')) {
          j += 2;
          while (j < n && /[0-9a-fA-F]/.test(line[j])) j++;
        } else {
          while (j < n && /[0-9.]/.test(line[j])) j++;
          if (j < n && (line[j] === 'e' || line[j] === 'E')) {
            let k = j + 1;
            if (line[k] === '+' || line[k] === '-') k++;
            if (/[0-9]/.test(line[k])) {
              j = k + 1;
              while (j < n && /[0-9]/.test(line[j])) j++;
            }
          }
        }
        result += '<span class="hl-number">' + escapeHtml(line.slice(i, j)) + '</span>';
        i = j;
        continue;
      }

      if (/[a-zA-Z_$]/.test(ch)) {
        let j = i;
        while (j < n && isWordChar(line[j])) j++;
        const word = line.slice(i, j);
        let k = j;
        while (k < n && (line[k] === ' ' || line[k] === '\t')) k++;
        const isCall = line[k] === '(';

        if (JS_KEYWORDS.has(word)) {
          result += '<span class="hl-keyword">' + escapeHtml(word) + '</span>';
        } else if (JS_BOOLEANS.has(word)) {
          result += '<span class="hl-boolean">' + escapeHtml(word) + '</span>';
        } else if (JS_GLOBALS.has(word)) {
          result += '<span class="hl-builtin">' + escapeHtml(word) + '</span>';
        } else if (isCall) {
          result += '<span class="hl-function">' + escapeHtml(word) + '</span>';
        } else {
          result += '<span class="hl-ident">' + escapeHtml(word) + '</span>';
        }
        i = j;
        continue;
      }

      if ('=+-*/%!&|?:<>.^~'.includes(ch)) {
        let j = i;
        while (j < n && '=+-*/%!&|?:<>.^~'.includes(line[j])) j++;
        // Don't swallow // or /* that start a comment
        let tok = line.slice(i, j);
        if (tok.length > 2 && (tok.startsWith('//') || tok.startsWith('/*'))) {
          tok = tok.slice(0, 2);
          j = i + 2;
        }
        if (tok === '//' || tok.startsWith('/*')) {
          // rewind so comment branch handles it
          i = i;
          // fall through: let next loop iteration take comment path
          // easiest: handle directly
          if (tok === '//') {
            result += '<span class="hl-comment">' + escapeHtml(line.slice(i)) + '</span>';
            break;
          }
          const end = line.indexOf('*/', i + 2);
          if (end === -1) {
            result += '<span class="hl-comment">' + escapeHtml(line.slice(i)) + '</span>';
            state.blockComment = true;
            break;
          }
          result += '<span class="hl-comment">' + escapeHtml(line.slice(i, end + 2)) + '</span>';
          i = end + 2;
          continue;
        }
        result += '<span class="hl-operator">' + escapeHtml(tok) + '</span>';
        i = j;
        continue;
      }

      if ('()[]{}'.includes(ch)) {
        result += '<span class="hl-bracket">' + escapeHtml(ch) + '</span>';
        i++;
        continue;
      }

      if (ch === ',' || ch === ';') {
        result += '<span class="hl-operator">' + escapeHtml(ch) + '</span>';
        i++;
        continue;
      }

      result += escapeHtml(ch);
      i++;
    }
    return result;
  }

  function consumeTemplate(line, start, state) {
    // start points at opening backtick, or 0 when continuing a template
    let html = '';
    let i = start;
    const n = line.length;
    let inStr = false;

    if (line[i] === '`') {
      html += '<span class="hl-string">`';
      i++;
      inStr = true;
    } else {
      html += '<span class="hl-string">';
      inStr = true;
    }

    const closeStr = () => {
      if (inStr) { html += '</span>'; inStr = false; }
    };

    while (i < n) {
      const ch = line[i];
      if (ch === '\\' && i + 1 < n) {
        html += escapeHtml(line.slice(i, i + 2));
        i += 2;
        continue;
      }
      if (ch === '`') {
        html += escapeHtml('`') + '</span>';
        inStr = false;
        state.template = false;
        return { html, index: i + 1 };
      }
      if (ch === '$' && line[i + 1] === '{') {
        closeStr();
        // find matching } respecting nesting/strings
        let depth = 1;
        let j = i + 2;
        let inS = null;
        while (j < n && depth > 0) {
          const c = line[j];
          if (inS) {
            if (c === '\\') { j += 2; continue; }
            if (c === inS) inS = null;
            j++;
            continue;
          }
          if (c === '"' || c === "'" || c === '`') { inS = c; j++; continue; }
          if (c === '{') depth++;
          else if (c === '}') depth--;
          j++;
        }
        html += '<span class="hl-operator">${</span>';
        const inner = line.slice(i + 2, depth === 0 ? j - 1 : j);
        html += highlightJSFragment(inner, null);
        if (depth === 0) html += '<span class="hl-operator">}</span>';
        i = j;
        if (i < n) {
          html += '<span class="hl-string">';
          inStr = true;
        }
        continue;
      }
      html += escapeHtml(ch);
      i++;
    }

    // end of line without closing backtick -> template continues
    closeStr();
    state.template = true;
    return { html, index: i };
  }

  /* ---------------- CSS ---------------- */

  function highlightCSS(code) {
    const lines = code.split('\n');
    const state = { comment: false, depth: 0 };
    return lines.map(line => highlightCSSLine(line, state)).join('\n');
  }

  function highlightCSSFragment(code, state) {
    const st = state || { comment: false, depth: 0 };
    const lines = code.split('\n');
    return lines.map(line => highlightCSSLine(line, st)).join('\n');
  }

  function highlightCSSLine(line, state) {
    let result = '';
    let i = 0;
    const n = line.length;

    if (state.comment) {
      const end = line.indexOf('*/');
      if (end === -1) {
        return '<span class="hl-comment">' + escapeHtml(line) + '</span>';
      }
      result += '<span class="hl-comment">' + escapeHtml(line.slice(0, end + 2)) + '</span>';
      i = end + 2;
      state.comment = false;
    }

    while (i < n) {
      const ch = line[i];
      const rest = line.slice(i);

      if (rest.startsWith('/*')) {
        const end = line.indexOf('*/', i + 2);
        if (end === -1) {
          result += '<span class="hl-comment">' + escapeHtml(rest) + '</span>';
          state.comment = true;
          break;
        }
        result += '<span class="hl-comment">' + escapeHtml(line.slice(i, end + 2)) + '</span>';
        i = end + 2;
        continue;
      }

      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < n && line[j] !== ch) {
          if (line[j] === '\\') j++;
          j++;
        }
        j = Math.min(j + 1, n);
        result += '<span class="hl-string">' + escapeHtml(line.slice(i, j)) + '</span>';
        i = j;
        continue;
      }

      if (ch === '#' && /[0-9a-fA-F]/.test(line[i + 1] || '')) {
        let j = i + 1;
        while (j < n && /[0-9a-fA-F]/.test(line[j])) j++;
        const len = j - (i + 1);
        if (len >= 3 && len <= 8) {
          result += '<span class="hl-number">' + escapeHtml(line.slice(i, j)) + '</span>';
          i = j;
          continue;
        }
      }

      if (ch === '@') {
        let j = i + 1;
        while (j < n && /[a-zA-Z-]/.test(line[j])) j++;
        result += '<span class="hl-keyword">' + escapeHtml(line.slice(i, j)) + '</span>';
        i = j;
        continue;
      }

      if (ch === '!' && rest.toLowerCase().startsWith('!important')) {
        result += '<span class="hl-keyword">!important</span>';
        i += 10;
        continue;
      }

      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(line[i + 1] || ''))) {
        let j = i;
        while (j < n && /[0-9.]/.test(line[j])) j++;
        while (j < n && /[a-zA-Z%]/.test(line[j])) j++;
        result += '<span class="hl-number">' + escapeHtml(line.slice(i, j)) + '</span>';
        i = j;
        continue;
      }

      if (ch === '.' || ch === '#') {
        if (/[a-zA-Z_-]/.test(line[i + 1] || '')) {
          let j = i + 1;
          while (j < n && /[a-zA-Z0-9_-]/.test(line[j])) j++;
          result += '<span class="hl-selector">' + escapeHtml(line.slice(i, j)) + '</span>';
          i = j;
          continue;
        }
      }

      if (/[a-zA-Z_*-]/.test(ch)) {
        let j = i;
        while (j < n && /[a-zA-Z0-9_*-]/.test(line[j])) j++;
        const word = line.slice(i, j);
        let k = j;
        while (k < n && (line[k] === ' ' || line[k] === '\t')) k++;
        const next = line[k] || '';

        if (word === '*') {
          result += '<span class="hl-selector">*</span>';
        } else if (next === '(') {
          result += '<span class="hl-function">' + escapeHtml(word) + '</span>';
        } else if (state.depth > 0 && next === ':') {
          result += '<span class="hl-property">' + escapeHtml(word) + '</span>';
        } else if (state.depth === 0 && (next === '{' || next === ',' || next === ':' || k >= n)) {
          result += '<span class="hl-selector">' + escapeHtml(word) + '</span>';
        } else if (/^--/.test(word)) {
          result += '<span class="hl-property">' + escapeHtml(word) + '</span>';
        } else {
          result += '<span class="hl-value">' + escapeHtml(word) + '</span>';
        }
        i = j;
        continue;
      }

      if (ch === '{') {
        result += '<span class="hl-bracket">{</span>';
        state.depth++;
        i++;
        continue;
      }
      if (ch === '}') {
        result += '<span class="hl-bracket">}</span>';
        state.depth = Math.max(0, state.depth - 1);
        i++;
        continue;
      }
      if ('()[]'.includes(ch)) {
        result += '<span class="hl-bracket">' + escapeHtml(ch) + '</span>';
        i++;
        continue;
      }
      if (':;,'.includes(ch) || ch === '>' || ch === '+' || ch === '~') {
        result += '<span class="hl-operator">' + escapeHtml(ch) + '</span>';
        i++;
        continue;
      }

      result += escapeHtml(ch);
      i++;
    }
    return result;
  }

  /* ---------------- HTML (+ embedded JS/CSS) ---------------- */

  function highlightTag(tag) {
    if (/^<!doctype/i.test(tag)) {
      return '<span class="hl-doctype">' + escapeHtml(tag) + '</span>';
    }
    if (tag.startsWith('<!--')) {
      return '<span class="hl-comment">' + escapeHtml(tag) + '</span>';
    }
    let out = '';
    let k = 0;
    const n = tag.length;
    out += '<span class="hl-bracket">&lt;</span>';
    k = 1;
    if (tag[k] === '/') {
      out += '<span class="hl-bracket">/</span>';
      k++;
    }
    const m = /^[A-Za-z][A-Za-z0-9-]*/.exec(tag.slice(k));
    if (m) {
      out += '<span class="hl-tag">' + escapeHtml(m[0]) + '</span>';
      k += m[0].length;
    }
    while (k < n) {
      const c = tag[k];
      if (c === '"' || c === "'") {
        let j = k + 1;
        while (j < n && tag[j] !== c) {
          if (tag[j] === '\\') j++;
          j++;
        }
        j = Math.min(j + 1, n);
        out += '<span class="hl-string">' + escapeHtml(tag.slice(k, j)) + '</span>';
        k = j;
        continue;
      }
      if (/[A-Za-z_:]/.test(c)) {
        let j = k;
        while (j < n && /[A-Za-z0-9_:.\-]/.test(tag[j])) j++;
        out += '<span class="hl-attr">' + escapeHtml(tag.slice(k, j)) + '</span>';
        k = j;
        continue;
      }
      if (c === '=') {
        out += '<span class="hl-operator">=</span>';
        k++;
        continue;
      }
      if (c === '/' || c === '>') {
        out += '<span class="hl-bracket">' + escapeHtml(c) + '</span>';
        k++;
        continue;
      }
      out += escapeHtml(c);
      k++;
    }
    return out;
  }

  function highlightHTML(code) {
    const lines = code.split('\n');
    const state = {
      htmlComment: false,
      inScript: false,
      inStyle: false,
      js: { blockComment: false, template: false },
      css: { comment: false, depth: 0 }
    };
    return lines.map(line => highlightHTMLLine(line, state)).join('\n');
  }

  function highlightHTMLLine(line, state) {
    let result = '';
    let i = 0;
    const n = line.length;

    if (state.htmlComment) {
      const end = line.indexOf('-->');
      if (end === -1) {
        return '<span class="hl-comment">' + escapeHtml(line) + '</span>';
      }
      result += '<span class="hl-comment">' + escapeHtml(line.slice(0, end + 3)) + '</span>';
      i = end + 3;
      state.htmlComment = false;
    }

    if (state.inScript) {
      const idx = line.toLowerCase().indexOf('</script');
      if (idx === -1) {
        return result + highlightJSLine(line.slice(i), state.js);
      }
      if (idx > i) {
        result += highlightJSLine(line.slice(i, idx), state.js);
      }
      state.inScript = false;
      state.js.blockComment = false;
      state.js.template = false;
      i = idx;
    }

    if (state.inStyle) {
      const idx = line.toLowerCase().indexOf('</style');
      if (idx === -1) {
        return result + highlightCSSLine(line.slice(i), state.css);
      }
      if (idx > i) {
        result += highlightCSSLine(line.slice(i, idx), state.css);
      }
      state.inStyle = false;
      i = idx;
    }

    while (i < n) {
      if (line.startsWith('<!--', i)) {
        const end = line.indexOf('-->', i + 4);
        if (end === -1) {
          result += '<span class="hl-comment">' + escapeHtml(line.slice(i)) + '</span>';
          state.htmlComment = true;
          break;
        }
        result += '<span class="hl-comment">' + escapeHtml(line.slice(i, end + 3)) + '</span>';
        i = end + 3;
        continue;
      }

      const scriptOpen = /^<script(?=[\s>])/i.exec(line.slice(i));
      if (scriptOpen) {
        let j = i;
        let inQ = null;
        while (j < n && line[j] !== '>') {
          const c = line[j];
          if (inQ) {
            if (c === inQ) inQ = null;
          } else if (c === '"' || c === "'") {
            inQ = c;
          }
          j++;
        }
        j = Math.min(j + 1, n);
        result += highlightTag(line.slice(i, j));
        i = j;
        state.inScript = true;
        // remainder of this line is script content
        const idx = line.toLowerCase().indexOf('</script', i);
        if (idx === -1) {
          if (i < n) result += highlightJSLine(line.slice(i), state.js);
          break;
        }
        if (idx > i) result += highlightJSLine(line.slice(i, idx), state.js);
        state.inScript = false;
        state.js.blockComment = false;
        state.js.template = false;
        i = idx;
        continue;
      }

      const styleOpen = /^<style(?=[\s>])/i.exec(line.slice(i));
      if (styleOpen) {
        let j = i;
        let inQ = null;
        while (j < n && line[j] !== '>') {
          const c = line[j];
          if (inQ) {
            if (c === inQ) inQ = null;
          } else if (c === '"' || c === "'") {
            inQ = c;
          }
          j++;
        }
        j = Math.min(j + 1, n);
        result += highlightTag(line.slice(i, j));
        i = j;
        state.inStyle = true;
        const idx = line.toLowerCase().indexOf('</style', i);
        if (idx === -1) {
          if (i < n) result += highlightCSSLine(line.slice(i), state.css);
          break;
        }
        if (idx > i) result += highlightCSSLine(line.slice(i, idx), state.css);
        state.inStyle = false;
        i = idx;
        continue;
      }

      if (line[i] === '<') {
        if (/^<!doctype/i.test(line.slice(i))) {
          const end = line.indexOf('>', i);
          const tag = end === -1 ? line.slice(i) : line.slice(i, end + 1);
          result += '<span class="hl-doctype">' + escapeHtml(tag) + '</span>';
          i += tag.length;
          continue;
        }
        let j = i + 1;
        let inQ = null;
        while (j < n && line[j] !== '>') {
          const c = line[j];
          if (inQ) {
            if (c === inQ) inQ = null;
          } else if (c === '"' || c === "'") {
            inQ = c;
          }
          j++;
        }
        j = Math.min(j + 1, n);
        result += highlightTag(line.slice(i, j));
        i = j;
        continue;
      }

      let j = line.indexOf('<', i);
      if (j === -1) j = n;
      result += escapeHtml(line.slice(i, j));
      i = j;
    }
    return result;
  }

  /* ---------------- plain (no colors) ---------------- */

  function highlightPlain(code) {
    return escapeHtml(code);
  }

  function highlightByLang(code, lang) {
    if (lang === 'tsl') return highlightTSL(code);
    if (lang === 'js') return highlightJS(code);
    if (lang === 'html') return highlightHTML(code);
    if (lang === 'css') return highlightCSS(code);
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

    function update() {
      const lang = forcedLang || detectLang();
      overlay.innerHTML = highlightByLang(textarea.value, lang) + '\n';
    }

    textarea.addEventListener('input', update);
    textarea.addEventListener('scroll', () => {
      overlay.scrollTop = textarea.scrollTop;
      overlay.scrollLeft = textarea.scrollLeft;
    });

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
