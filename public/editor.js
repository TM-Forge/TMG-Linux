// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

(function() {
  const editor = document.getElementById('code-editor');
  const lineNumbers = document.getElementById('line-numbers');
  const editorWrapper = document.getElementById('editor-wrapper');
  const editorPlaceholder = document.getElementById('editor-placeholder');
  const editorTabs = document.getElementById('editor-tabs');

  let currentFile = null;
  let openFiles = {};
  let fileContents = {};
  let undoStack = [];
  let redoStack = [];
  let saveTimeout = null;
  let lastSavedContent = '';
  const INDENT_UNIT = '    ';
  const INDENT_WIDTH = 4;
  // Leading spaces on each line that were produced by Tab/Enter indentation
  // (as opposed to spaces typed by hand). Backspace removes a whole tab stop
  // only inside this tracked prefix; manual spaces always delete one at a time.
  let lineMeta = [];
  let lastObservedValue = '';
  let lastObservedMeta = [];

  editor.disabled = true;

  // Keep the gutter in a transform track instead of its own scroll container
  // (VS Code/Monaco style): a horizontal scrollbar reduces the textarea's
  // client height, so syncing gutter.scrollTop would clamp 10px early at the
  // bottom. Translating an inner track always matches editor.scrollTop.
  if (lineNumbers) {
    let inner = document.getElementById('line-numbers-inner');
    if (!inner) {
      inner = document.createElement('div');
      inner.id = 'line-numbers-inner';
      inner.className = 'line-numbers-inner';
      lineNumbers.appendChild(inner);
    }
    lineNumbers._inner = inner;
  }

  function syncEditorScroll() {
    if (lineNumbers && lineNumbers._inner) {
      lineNumbers._inner.style.transform = 'translateY(' + (-editor.scrollTop) + 'px)';
    }
    const overlay = document.getElementById('syntax-overlay');
    if (overlay) {
      if (overlay.scrollTop !== editor.scrollTop) overlay.scrollTop = editor.scrollTop;
      if (overlay.scrollLeft !== editor.scrollLeft) overlay.scrollLeft = editor.scrollLeft;
    }
    if (typeof window.onEditorScroll === 'function') window.onEditorScroll(editor);
  }

  if (editorTabs) {
    editorTabs.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        editorTabs.scrollLeft += e.deltaY;
      }
    }, { passive: false });

    let dragTab = null;

    editorTabs.addEventListener('dragstart', (e) => {
      const tab = e.target.closest('.editor-tab');
      if (!tab) return;
      dragTab = tab;
      tab.style.opacity = '0.4';
      e.dataTransfer.effectAllowed = 'move';

      // Hide native drag image: the tab just stays faded in place while dragging
      const blank = document.createElement('canvas');
      blank.width = blank.height = 1;
      e.dataTransfer.setDragImage(blank, 0, 0);
    });

    editorTabs.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const tab = e.target.closest('.editor-tab');
      if (!tab || tab === dragTab) return;
      const rect = tab.getBoundingClientRect();
      const mid = rect.left + rect.width / 2;
      if (e.clientX < mid) {
        tab.parentNode.insertBefore(dragTab, tab);
      } else {
        tab.parentNode.insertBefore(dragTab, tab.nextSibling);
      }
    });

    editorTabs.addEventListener('dragend', () => {
      if (dragTab) dragTab.style.opacity = '';
      dragTab = null;
    });
  }

  // Compact editor header menu: jump to any open tab when many files are open.
  const tabsOverflowBtn = document.getElementById('editor-tabs-overflow');
  const tabsMenu = document.getElementById('editor-tabs-menu');
  function closeTabsMenu() {
    if (tabsMenu) tabsMenu.style.display = 'none';
    if (tabsOverflowBtn) tabsOverflowBtn.classList.remove('active');
  }
  function buildTabsMenu() {
    if (!tabsMenu || !editorTabs) return;
    tabsMenu.replaceChildren();
    const tabs = Array.from(editorTabs.querySelectorAll('.editor-tab'));
    if (!tabs.length) {
      const empty = document.createElement('div');
      empty.className = 'editor-tabs-menu-empty';
      empty.textContent = 'No open tabs';
      tabsMenu.appendChild(empty);
      return;
    }
    tabs.forEach(tab => {
      const item = document.createElement('div');
      item.className = 'editor-tabs-menu-item' + (tab.classList.contains('active') ? ' active' : '');
      const name = document.createElement('span');
      name.className = 'editor-tabs-menu-name';
      const label = tab.querySelector('.editor-tab-name');
      name.textContent = (label ? label.textContent : tab.title || tab.textContent || '').replace(/\s*×$/, '');
      item.title = tab.title || name.textContent;
      item.appendChild(name);
      item.addEventListener('mousedown', event => event.preventDefault());
      item.addEventListener('click', () => {
        closeTabsMenu();
        tab.click();
        ensureTabVisible(tab);
      });
      tabsMenu.appendChild(item);
    });
    if (tabsOverflowBtn) tabsOverflowBtn.title = 'All open tabs (' + tabs.length + ')';
  }
  window.refreshEditorTabsMenu = function() {
    if (tabsMenu && tabsMenu.style.display === 'block') buildTabsMenu();
  };
  window.closeEditorTabsMenu = closeTabsMenu;
  if (tabsOverflowBtn && tabsMenu) {
    tabsOverflowBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (tabsMenu.style.display === 'block') {
        closeTabsMenu();
        return;
      }
      buildTabsMenu();
      tabsMenu.style.display = 'block';
      tabsOverflowBtn.classList.add('active');
      const rect = tabsOverflowBtn.getBoundingClientRect();
      const width = Math.min(tabsMenu.offsetWidth || 240, window.innerWidth - 16);
      let left = rect.right - width;
      if (left < 8) left = 8;
      let top = rect.bottom + 2;
      if (top + tabsMenu.offsetHeight > window.innerHeight - 8) top = Math.max(8, rect.top - tabsMenu.offsetHeight - 2);
      tabsMenu.style.left = Math.round(left) + 'px';
      tabsMenu.style.top = Math.round(top) + 'px';
    });
    document.addEventListener('mousedown', (event) => {
      if (tabsMenu.style.display !== 'block') return;
      if (tabsMenu.contains(event.target) || tabsOverflowBtn.contains(event.target)) return;
      closeTabsMenu();
    });
    window.addEventListener('resize', closeTabsMenu);
    window.addEventListener('blur', closeTabsMenu);
    if (editorTabs) editorTabs.addEventListener('scroll', closeTabsMenu);
  }

  // TSL keywords for syntax highlighting
  const TSL_KEYWORDS = [
    'set', 'if', 'else', 'for', 'in', 'while', 'function', 'public',
    'return', 'break', 'continue', 'pass', 'true', 'false', 'null',
    'and', 'or', 'not'
  ];

  const TSL_BUILTINS = [
    'print', 'range', 'append', 'length', 'keys', 'values',
    'abs', 'sqrt', 'pow', 'floor', 'ceil', 'round',
    'min', 'max', 'sin', 'cos', 'tan', 'log', 'exp',
    'random', 'PI'
  ];

  let pendingBeforeInput = null;
  editor.addEventListener('beforeinput', () => {
    syncLineMeta();
    pendingBeforeInput = {
      content: editor.value,
      selectionStart: editor.selectionStart,
      selectionEnd: editor.selectionEnd,
      t: Date.now()
    };
  });

  editor.addEventListener('input', () => {
    syncLineMetaFromInput();
    updateLineNumbers();
    syncEditorScroll();
    updateCursorPosition();
    scheduleSave();
    // Make typing undoable: keep the pre-change snapshot at burst boundaries.
    if (pendingBeforeInput) {
      const last = undoStack[undoStack.length - 1];
      if (!last || (Date.now() - (last.t || 0)) > 1500) {
        undoStack.push(pendingBeforeInput);
        if (undoStack.length > 100) {
          undoStack.shift();
        }
        redoStack = [];
      }
      pendingBeforeInput = null;
    }
  });

  editor.addEventListener('scroll', syncEditorScroll);

  editor.addEventListener('keydown', (e) => {
    handleEditorKeydown(e);
    // If the editor handled the key (preventDefault was called), stop the
    // event from bubbling to the document-level keyboard-shortcut handler,
    // which would otherwise fire the same action again (e.g. Ctrl+S would
    // save twice and trigger two hot-reload builds).
    if (e.defaultPrevented) e.stopPropagation();
  });

  editor.addEventListener('click', () => {
    updateCursorPosition();
  });

  editor.addEventListener('keyup', () => {
    updateCursorPosition();
  });

  editor.addEventListener('select', updateCursorPosition);
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === editor) updateCursorPosition();
  });

  function handleEditorKeydown(e) {
    const key = typeof e.key === 'string' ? e.key.toLowerCase() : '';
    const mod = e.ctrlKey || e.metaKey;

    // Ctrl+S - Save
    if (mod && key === 's') {
      e.preventDefault();
      saveFile();
      return;
    }

    // Ctrl+Z - Undo
    if (mod && key === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
      return;
    }

    // Ctrl+Y or Ctrl+Shift+Z - Redo
    if ((mod && key === 'y') || (mod && e.shiftKey && key === 'z')) {
      e.preventDefault();
      redo();
      return;
    }

    // Ctrl+F - Find
    if (mod && key === 'f') {
      e.preventDefault();
      showFindWidget();
      return;
    }

    // Ctrl+[ - Outdent
    if (mod && e.key === '[') {
      e.preventDefault();
      indentSelection(-1);
      return;
    }

    // Ctrl+] - Indent
    if (mod && e.key === ']') {
      e.preventDefault();
      indentSelection(1);
      return;
    }

    // Tab - accept the open autocomplete suggestion, otherwise indent.
    // The autocomplete check must come BEFORE preventDefault: returning
    // without preventing lets the event bubble to the document-level
    // autocomplete handler, which inserts the selected item.
    if (e.key === 'Tab') {
      const acWidget = document.getElementById('autocomplete-widget');
      if (acWidget && acWidget.style.display !== 'none') return;
      e.preventDefault();
      if (e.shiftKey) {
        indentSelection(-1);
      } else {
        indentSelection(1);
      }
      return;
    }

    // Enter - New line with auto indentation (but let autocomplete accept
    // its highlighted item while the suggestion list is open)
    if (e.key === 'Enter') {
      const acWidget = document.getElementById('autocomplete-widget');
      if (acWidget && acWidget.style.display !== 'none') return;
      e.preventDefault();
      insertNewLine();
      return;
    }

    // Backspace at the start of a line's indentation: a Tab/Enter-generated
    // indent is removed as one tab unit (4 spaces, or back to the previous
    // tab stop when the caret sits inside it). Spaces the user typed by hand
    // keep the browser's normal one-character backspace.
    if (e.key === 'Backspace' && !mod && !e.altKey && editor.selectionStart === editor.selectionEnd) {
      syncLineMeta();
      const pos = editor.selectionStart;
      const value = editor.value;
      const start = lineStartAt(value, pos);
      const col = pos - start;
      if (col > 0) {
        const lineIndex = value.substring(0, start).split('\n').length - 1;
        const meta = lineMeta[lineIndex] || 0;
        if (meta > 0 && col <= meta) {
          const target = Math.floor((col - 1) / INDENT_WIDTH) * INDENT_WIDTH;
          const removeLen = col - target;
          if (removeLen > 0) {
            e.preventDefault();
            saveUndoState();
            setEditorValue(value.substring(0, pos - removeLen) + value.substring(pos));
            editor.setSelectionRange(pos - removeLen, pos - removeLen);
            revealCursor();
            notifyExternalEdit();
            return;
          }
        }
      }
    }

    // Escape - Close widgets
    if (e.key === 'Escape') {
      closeAllMenus();
      const findWidget = document.getElementById('find-widget');
      if (findWidget) findWidget.style.display = 'none';
      const findCount = document.getElementById('find-count');
      if (findCount) findCount.textContent = '';
      const findPos = document.getElementById('find-position');
      if (findPos) findPos.textContent = '';
      const matchHl = document.getElementById('match-highlight');
      if (matchHl) matchHl.style.display = 'none';
      if (window.editor && window.editor.clearLineHighlight) window.editor.clearLineHighlight();
    }
  }

  function undo() {
    if (undoStack.length === 0) return;
    const currentContent = editor.value;
    const currentSelection = { selectionStart: editor.selectionStart, selectionEnd: editor.selectionEnd };
    const lastState = undoStack.pop();
    const currentMeta = lineMeta.slice();
    editor.value = lastState.content;
    lineMeta = Array.isArray(lastState.meta) ? lastState.meta.slice() : new Array(lastState.content.split('\n').length).fill(0);
    lastObservedValue = lastState.content;
    lastObservedMeta = lineMeta.slice();
    editor.focus();
    editor.setSelectionRange(lastState.selectionStart, lastState.selectionEnd);
    redoStack.push({ content: currentContent, ...currentSelection, meta: currentMeta });
    revealCursor();
    notifyExternalEdit();
  }

  function redo() {
    if (redoStack.length === 0) return;
    const currentContent = editor.value;
    const currentSelection = { selectionStart: editor.selectionStart, selectionEnd: editor.selectionEnd };
    const nextState = redoStack.pop();
    const currentMeta = lineMeta.slice();
    editor.value = nextState.content;
    lineMeta = Array.isArray(nextState.meta) ? nextState.meta.slice() : new Array(nextState.content.split('\n').length).fill(0);
    lastObservedValue = nextState.content;
    lastObservedMeta = lineMeta.slice();
    editor.focus();
    editor.setSelectionRange(nextState.selectionStart, nextState.selectionEnd);
    undoStack.push({ content: currentContent, ...currentSelection, meta: currentMeta });
    revealCursor();
    notifyExternalEdit();
  }

  function revealCursor() {
    const style = getComputedStyle(editor);
    const lineHeight = parseFloat(style.lineHeight) || 22;
    const paddingTop = parseFloat(style.paddingTop) || 8;
    const value = editor.value;
    const pos = editor.selectionStart;
    const lineIndex = value.substring(0, pos).split('\n').length - 1;
    const lineTop = paddingTop + lineIndex * lineHeight;
    const lineBottom = lineTop + lineHeight;
    if (lineTop < editor.scrollTop) {
      editor.scrollTop = Math.max(0, lineTop - paddingTop);
    } else if (lineBottom > editor.scrollTop + editor.clientHeight) {
      editor.scrollTop = Math.max(0, lineBottom - editor.clientHeight + paddingTop);
    }
    syncEditorScroll();
  }

  function lineStartAt(value, pos) {
    return pos <= 0 ? 0 : value.lastIndexOf('\n', pos - 1) + 1;
  }

  function leadingSpaces(text) {
    let n = 0;
    while (text.charAt(n) === ' ') n++;
    return n;
  }

  function lineIndexAt(text, offset) {
    let line = 0;
    const end = Math.min(offset, text.length);
    for (let i = 0; i < end; i++) if (text.charCodeAt(i) === 10) line++;
    return line;
  }

  function lineStartOffset(text, line) {
    let pos = 0;
    for (let i = 0; i < line; i++) {
      const next = text.indexOf('\n', pos);
      if (next < 0) return text.length;
      pos = next + 1;
    }
    return pos;
  }

  function blankMeta(value, meta) {
    const count = value.split('\n').length;
    if (!Array.isArray(meta)) return new Array(count).fill(0);
    const out = meta.slice(0, count);
    while (out.length < count) out.push(0);
    return out;
  }

  // Rebuilds the per-line tab-indent metadata after a text change. Only the
  // leading run of Tab/Enter-generated spaces matters; any manual edit inside
  // it shrinks or ends the tracked prefix instead of adding to it.
  function remapLineMeta(oldValue, oldMetaIn, newValue) {
    if (oldValue === newValue) return blankMeta(newValue, oldMetaIn);
    const oldMeta = blankMeta(oldValue, oldMetaIn);
    const oldLines = oldValue.split('\n');
    const newLines = newValue.split('\n');
    let p = 0;
    const minLen = Math.min(oldValue.length, newValue.length);
    while (p < minLen && oldValue.charCodeAt(p) === newValue.charCodeAt(p)) p++;
    let s = 0;
    while (s < minLen - p && oldValue.charCodeAt(oldValue.length - 1 - s) === newValue.charCodeAt(newValue.length - 1 - s)) s++;
    const oldEnd = oldValue.length - s;
    const newEnd = newValue.length - s;

    const oldStartLine = lineIndexAt(oldValue, p);
    const oldEndLine = lineIndexAt(oldValue, oldEnd);
    const newEndLine = lineIndexAt(newValue, newEnd);
    const oldStartPos = lineStartOffset(oldValue, oldStartLine);
    const newStartPos = lineStartOffset(newValue, oldStartLine);
    const oldLineText = oldLines[oldStartLine] || '';
    const newLineText = newLines[oldStartLine] || '';
    const oldIndent = leadingSpaces(oldLineText);
    const newIndent = leadingSpaces(newLineText);
    const oldMetaStart = oldMeta[oldStartLine] || 0;
    const pInOldLine = p - oldStartPos;
    const pInNewLine = p - newStartPos;

    let startMeta;
    if (oldEndLine !== oldStartLine || newEndLine !== oldStartLine) {
      if (pInOldLine >= oldIndent) startMeta = Math.min(oldMetaStart, newIndent);
      else startMeta = Math.min(oldMetaStart, Math.max(0, pInOldLine), newIndent);
    } else {
      const removed = oldValue.slice(p, oldEnd);
      const inserted = newValue.slice(p, newEnd);
      if (pInOldLine >= oldIndent) {
        startMeta = Math.min(oldMetaStart, newIndent);
      } else if (pInOldLine < oldMetaStart) {
        const removedMeta = removed.indexOf('\n') === -1
          ? Math.max(0, Math.min(removed.length, oldMetaStart - pInOldLine))
          : Math.max(0, oldMetaStart - pInOldLine);
        if (inserted.length === 0) startMeta = Math.max(0, oldMetaStart - removedMeta);
        else if (/^ +$/.test(inserted)) startMeta = Math.min(pInOldLine, newIndent);
        else startMeta = Math.min(pInOldLine, newIndent);
      } else {
        startMeta = Math.min(oldMetaStart, Math.max(0, pInOldLine), newIndent);
      }
    }
    if (newIndent === 0) startMeta = 0;
    startMeta = Math.max(0, Math.min(startMeta, newIndent));

    const out = [];
    for (let i = 0; i < oldStartLine; i++) out.push(oldMeta[i] || 0);
    out.push(startMeta);
    if (newEndLine > oldStartLine) {
      for (let i = oldStartLine + 1; i < newEndLine; i++) out.push(0);
      let suffixMeta = 0;
      if (oldEndLine === oldStartLine) {
        suffixMeta = Math.min(oldMetaStart, leadingSpaces(newLines[newEndLine] || ''));
      }
      out.push(suffixMeta);
    }
    const suffixCount = oldLines.length - 1 - oldEndLine;
    for (let i = 0; i < suffixCount; i++) out.push(oldMeta[oldEndLine + 1 + i] || 0);
    while (out.length < newLines.length) out.push(0);
    return out.slice(0, newLines.length);
  }

  function syncLineMeta() {
    if (editor.value === lastObservedValue) return;
    lineMeta = remapLineMeta(lastObservedValue, lastObservedMeta, editor.value);
    lastObservedValue = editor.value;
    lastObservedMeta = lineMeta.slice();
  }

  function syncLineMetaFromInput() {
    if (editor.value === lastObservedValue) return;
    lineMeta = remapLineMeta(lastObservedValue, lastObservedMeta, editor.value);
    lastObservedValue = editor.value;
    lastObservedMeta = lineMeta.slice();
  }

  function setEditorValue(nextValue, explicitMeta) {
    const oldValue = editor.value;
    const oldMeta = lastObservedValue === oldValue ? lastObservedMeta : blankMeta(oldValue, lineMeta);
    editor.value = nextValue;
    if (explicitMeta) lineMeta = blankMeta(nextValue, explicitMeta);
    else lineMeta = remapLineMeta(oldValue, oldMeta, nextValue);
    lastObservedValue = nextValue;
    lastObservedMeta = lineMeta.slice();
  }

  function resetEditorMeta(nextValue) {
    lineMeta = new Array((nextValue || '').split('\n').length).fill(0);
    lastObservedValue = nextValue || '';
    lastObservedMeta = lineMeta.slice();
  }

  function mapOffsetThroughEdits(originalPos, edits) {
    let mapped = originalPos;
    // Apply edits from the end so earlier offsets are unaffected while mapping.
    const sorted = edits.slice().sort((a, b) => b.pos - a.pos);
    for (const e of sorted) {
      if (e.pos + e.removeLen <= mapped) {
        mapped += e.insert.length - e.removeLen;
      } else if (e.pos < mapped) {
        mapped = e.pos + e.insert.length;
      }
    }
    return mapped;
  }

  // VS Code-like indent/outdent: operates on every line touched by the
  // selection (even a collapsed caret indents its current line from the
  // start), and maps the selection/caret through the edits.
  function indentSelection(direction) {
    const value = editor.value;
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    let effectiveEnd = end;
    if (end > start && value[end - 1] === '\n') effectiveEnd = end - 1;

    const lineStarts = [];
    let cursor = lineStartAt(value, start);
    while (true) {
      lineStarts.push(cursor);
      if (cursor >= effectiveEnd) break;
      const next = value.indexOf('\n', cursor);
      if (next < 0) break;
      cursor = next + 1;
      if (cursor > effectiveEnd) break;
    }

    const edits = [];
    for (const pos of lineStarts) {
      if (direction > 0) {
        edits.push({ pos, removeLen: 0, insert: INDENT_UNIT });
      } else {
        let removeLen = 0;
        if (value[pos] === '\t') removeLen = 1;
        else {
          while (removeLen < INDENT_WIDTH && value[pos + removeLen] === ' ') removeLen++;
        }
        if (removeLen > 0) edits.push({ pos, removeLen, insert: '' });
      }
    }
    if (edits.length === 0) return;

    saveUndoState();
    syncLineMeta();
    const nextMeta = blankMeta(value, lineMeta);
    for (const pos of lineStarts) {
      const lineIdx = lineIndexAt(value, pos);
      if (direction > 0) {
        nextMeta[lineIdx] = (nextMeta[lineIdx] || 0) + INDENT_WIDTH;
      } else {
        const removedIsTab = value[pos] === '\t';
        if (!removedIsTab) {
          const after = value.slice(pos).match(/^ */)[0].length;
          const removed = Math.min(INDENT_WIDTH, after);
          nextMeta[lineIdx] = Math.max(0, (nextMeta[lineIdx] || 0) - Math.min(nextMeta[lineIdx] || 0, removed));
        }
      }
    }
    let nextValue = value;
    for (const e of edits.slice().sort((a, b) => b.pos - a.pos)) {
      nextValue = nextValue.slice(0, e.pos) + e.insert + nextValue.slice(e.pos + e.removeLen);
    }
    const nextStart = mapOffsetThroughEdits(start, edits);
    const nextEnd = mapOffsetThroughEdits(end, edits);
    setEditorValue(nextValue, nextMeta);
    editor.setSelectionRange(nextStart, nextEnd);
    revealCursor();
    notifyExternalEdit();
  }

  function insertNewLine() {
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const value = editor.value;
    saveUndoState();
    syncLineMeta();

    const lineStart = lineStartAt(value, start);
    const beforeCaret = value.substring(lineStart, start);
    const baseIndent = (beforeCaret.match(/^[ \t]*/) || [''])[0];
    // TSL blocks end with ':' — indent the new line one extra level, like VS Code.
    const extraIndent = /:[ \t]*$/.test(beforeCaret) ? INDENT_UNIT : '';
    const insertion = '\n' + baseIndent + extraIndent;

    const lineIdx = lineIndexAt(value, start);
    const nextMeta = blankMeta(value, lineMeta);
    const inheritedMeta = Math.min(lineMeta[lineIdx] || 0, baseIndent.length);
    const newLineMeta = inheritedMeta + extraIndent.length;
    // The new line sits right after lineIdx; existing following lines shift.
    nextMeta.splice(lineIdx + 1, 0, newLineMeta);
    const leftIndentMeta = Math.min(lineMeta[lineIdx] || 0, start - lineStart);
    nextMeta[lineIdx] = leftIndentMeta;

    setEditorValue(value.substring(0, start) + insertion + value.substring(end), nextMeta);
    const caret = start + insertion.length;
    editor.setSelectionRange(caret, caret);
    revealCursor();
    notifyExternalEdit();
  }

  function getCurrentLineInfo(value, pos) {
    let lineStart = pos;
    while (lineStart > 0 && value[lineStart - 1] !== '\n') lineStart--;
    
    let lineEnd = pos;
    while (lineEnd < value.length && value[lineEnd] !== '\n') lineEnd++;
    
    return {
      start: lineStart,
      end: lineEnd,
      text: value.substring(lineStart, lineEnd),
      number: value.substring(0, lineStart).split('\n').length
    };
  }

  function updateLineNumbers() {
    if (!lineNumbers) return;
    const lines = editor.value.split('\n').length;
    const digits = String(lines).length;
    lineNumbers.style.width = (Math.max(digits * 8 + 12, 28)) + 'px';
    const nums = [];
    for (let i = 1; i <= lines; i++) nums.push('<span data-line="' + i + '">' + i + '</span>');
    if (lineNumbers._inner) lineNumbers._inner.innerHTML = nums.join('\n');
    else lineNumbers.innerHTML = nums.join('\n');
    syncEditorScroll();
  }

  // Shared VS Code-style caret measurement: a hidden mirror copies the exact
  // textarea metrics (font, line-height, padding, tab-size, wrapping) so
  // popups and overlays can be placed on the real caret line/column even with
  // tabs, long horizontal lines and scroll offsets.
  function getCaretCoordinates(position) {
    const rect = editor.getBoundingClientRect();
    const style = getComputedStyle(editor);
    const mirror = document.createElement('div');
    Object.assign(mirror.style, {
      position: 'fixed',
      visibility: 'hidden',
      top: '0',
      left: '-9999px',
      pointerEvents: 'none',
      boxSizing: style.boxSizing,
      width: style.width,
      height: 'auto',
      font: style.font,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      fontStyle: style.fontStyle,
      lineHeight: style.lineHeight,
      letterSpacing: style.letterSpacing,
      wordSpacing: style.wordSpacing,
      textIndent: style.textIndent,
      tabSize: style.tabSize,
      padding: style.padding,
      border: style.border,
      textTransform: style.textTransform,
      whiteSpace: style.whiteSpace || 'pre',
      wordWrap: style.wordWrap || 'normal',
      overflowWrap: style.overflowWrap || 'normal',
      wordBreak: style.wordBreak || 'normal',
      fontKerning: style.fontKerning,
      fontVariantLigatures: style.fontVariantLigatures,
    });
    mirror.textContent = editor.value.substring(0, position);
    const marker = document.createElement('span');
    marker.textContent = '\u200b';
    mirror.appendChild(marker);
    document.body.appendChild(mirror);
    const mirrorRect = mirror.getBoundingClientRect();
    const markerRect = marker.getBoundingClientRect();
    const left = markerRect.left - mirrorRect.left + editor.clientLeft - editor.scrollLeft;
    const top = markerRect.top - mirrorRect.top + editor.clientTop - editor.scrollTop;
    const lineHeight = parseFloat(style.lineHeight) || 22;
    document.body.removeChild(mirror);
    return { left: rect.left + left, top: rect.top + top, lineHeight, editorRect: rect };
  }

  function updateCursorPosition() {
    const pos = editor.selectionStart;
    const value = editor.value;
    const lineStart = pos <= 0 ? 0 : value.lastIndexOf('\n', pos - 1) + 1;
    const line = value.substring(0, lineStart).split('\n').length;
    const column = pos - lineStart + 1;
    if (window.updateStatusBar) {
      window.updateStatusBar('Ln ' + line + ', Col ' + column);
    }
  }

  // Image files open in a preview pane instead of the text buffer
  const IMAGE_EXTS = ['png'];
  const AUDIO_EXTS = ['wav'];
  const imagePreview = document.getElementById('image-preview');
  const imagePreviewInfo = document.getElementById('image-preview-info');
  const imagePreviewImg = document.getElementById('image-preview-img');
  let imageObjectUrl = null;

  // Zoom / pan state for the image preview (zoom 1 = fit, translate in px)
  let imgZoom = 1;
  let imgTx = 0;
  let imgTy = 0;
  const imageStage = document.getElementById('image-preview-stage');
  const imageZoomLevel = document.getElementById('img-zoom-level');

  function applyImgTransform() {
    imagePreviewImg.style.transform =
      'translate(' + imgTx + 'px, ' + imgTy + 'px) scale(' + imgZoom + ')';
    if (imageZoomLevel) imageZoomLevel.textContent = Math.round(imgZoom * 100) + '%';
  }

  function resetImgView() {
    imgZoom = 1;
    imgTx = 0;
    imgTy = 0;
    applyImgTransform();
  }

  // Zoom keeping the point under (cx, cy) — relative to the stage center — fixed
  function zoomImgBy(factor, cx, cy) {
    const next = Math.min(20, Math.max(0.1, imgZoom * factor));
    if (next === imgZoom) return;
    imgTx = cx - (cx - imgTx) * (next / imgZoom);
    imgTy = cy - (cy - imgTy) * (next / imgZoom);
    imgZoom = next;
    applyImgTransform();
  }

  if (imageStage) {
    // Wheel = zoom towards the cursor
    imageStage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = imageStage.getBoundingClientRect();
      zoomImgBy(
        e.deltaY < 0 ? 1.15 : 1 / 1.15,
        e.clientX - (rect.left + rect.width / 2),
        e.clientY - (rect.top + rect.height / 2)
      );
    }, { passive: false });

    // Drag = pan
    let panActive = false;
    let panStartX = 0;
    let panStartY = 0;
    let panOriginTx = 0;
    let panOriginTy = 0;

    imageStage.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      panActive = true;
      panStartX = e.clientX;
      panStartY = e.clientY;
      panOriginTx = imgTx;
      panOriginTy = imgTy;
      imageStage.classList.add('dragging');
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!panActive) return;
      imgTx = panOriginTx + (e.clientX - panStartX);
      imgTy = panOriginTy + (e.clientY - panStartY);
      applyImgTransform();
    });

    window.addEventListener('mouseup', () => {
      if (!panActive) return;
      panActive = false;
      imageStage.classList.remove('dragging');
    });

    // Double-click = back to fit
    imageStage.addEventListener('dblclick', resetImgView);

    const zoomOutBtn = document.getElementById('img-zoom-out');
    const zoomInBtn = document.getElementById('img-zoom-in');
    const zoomFitBtn = document.getElementById('img-zoom-fit');
    if (zoomOutBtn) zoomOutBtn.addEventListener('click', () => zoomImgBy(1 / 1.25, 0, 0));
    if (zoomInBtn) zoomInBtn.addEventListener('click', () => zoomImgBy(1.25, 0, 0));
    if (zoomFitBtn) zoomFitBtn.addEventListener('click', resetImgView);
  }

  function isImagePath(filePath) {
    if (!filePath) return false;
    const dot = filePath.lastIndexOf('.');
    return dot > filePath.lastIndexOf('/') &&
      IMAGE_EXTS.indexOf(filePath.slice(dot + 1).toLowerCase()) !== -1;
  }

  const audioPreview = document.getElementById('audio-preview');
  const audioPreviewInfo = document.getElementById('audio-preview-info');
  const audioPreviewPlayer = document.getElementById('audio-preview-player');
  const audioStopBtn = document.getElementById('audio-stop-btn');
  let audioObjectUrl = null;

  function isAudioPath(filePath) {
    if (!filePath) return false;
    const dot = filePath.lastIndexOf('.');
    return dot > filePath.lastIndexOf('/') &&
      AUDIO_EXTS.indexOf(filePath.slice(dot + 1).toLowerCase()) !== -1;
  }

  function hideAudioView() {
    editorWrapper.classList.remove('audio-mode');
    if (audioPreviewPlayer) {
      try { audioPreviewPlayer.pause(); } catch (e) {}
      audioPreviewPlayer.removeAttribute('src');
      try { audioPreviewPlayer.load(); } catch (e) {}
    }
    if (audioPreviewInfo) audioPreviewInfo.textContent = '';
    if (audioObjectUrl) { URL.revokeObjectURL(audioObjectUrl); audioObjectUrl = null; }
  }

  if (audioStopBtn && audioPreviewPlayer) {
    audioStopBtn.addEventListener('click', () => {
      try { audioPreviewPlayer.pause(); audioPreviewPlayer.currentTime = 0; } catch (e) {}
    });
  }

  function openAudioView(filePath) {
    const name = filePath.split('/').pop();
    hideImageView();
    if (window.updateStatusBar) window.updateStatusBar('');
    editorWrapper.classList.add('active', 'audio-mode');
    editorPlaceholder.style.display = 'none';
    editor.value = '';
    resetEditorMeta('');
    lastSavedContent = '';
    fileContents[filePath] = '';
    savedContents[filePath] = '';
    if (audioObjectUrl) { URL.revokeObjectURL(audioObjectUrl); audioObjectUrl = null; }
    audioPreviewPlayer.removeAttribute('src');
    audioPreviewInfo.textContent = name + ' — loading…';

    const requested = filePath;
    const project = window.currentProjectPath || '';
    fetch('/api/files/raw?project=' + encodeURIComponent(project) + '&path=' + encodeURIComponent(filePath))
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
      .then(async blob => {
        if (currentFile !== requested) return;
        audioObjectUrl = URL.createObjectURL(blob);
        let format = '';
        try {
          const buffer = await blob.arrayBuffer();
          const view = new DataView(buffer);
          if (buffer.byteLength >= 12 &&
              String.fromCharCode(...new Uint8Array(buffer, 0, 4)) === 'RIFF' &&
              String.fromCharCode(...new Uint8Array(buffer, 8, 4)) === 'WAVE') {
            let offset = 12;
            while (offset + 8 <= buffer.byteLength) {
              const id = String.fromCharCode(...new Uint8Array(buffer, offset, 4));
              const size = view.getUint32(offset + 4, true);
              if (id === 'fmt ' && offset + 24 <= buffer.byteLength) {
                const channels = view.getUint16(offset + 10, true);
                const rate = view.getUint32(offset + 12, true);
                const bits = view.getUint16(offset + 22, true);
                format = rate + ' Hz · ' + channels + ' ch · ' + bits + '-bit';
                break;
              }
              offset += 8 + size + (size % 2);
            }
          }
        } catch (e) {}
        if (currentFile !== requested) return;
        audioPreviewPlayer.onloadedmetadata = () => {
          if (currentFile !== requested) return;
          const parts = [name];
          if (isFinite(audioPreviewPlayer.duration)) {
            parts.push(audioPreviewPlayer.duration.toFixed(2) + ' s');
          }
          if (format) parts.push(format);
          parts.push(formatBytes(blob.size));
          audioPreviewInfo.textContent = parts.join('  ·  ');
        };
        audioPreviewPlayer.onerror = () => {
          if (currentFile !== requested) return;
          audioPreviewInfo.textContent = name + ' — failed to load audio';
        };
        audioPreviewPlayer.src = audioObjectUrl;
      })
      .catch(e => {
        if (currentFile !== requested) return;
        audioPreviewInfo.textContent = name + ' — failed to load: ' + e.message;
      });
  }

  function formatBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function hideImageView() {
    editorWrapper.classList.remove('image-mode');
    imagePreviewImg.removeAttribute('src');
    imagePreviewInfo.textContent = '';
    resetImgView();
    if (imageObjectUrl) { URL.revokeObjectURL(imageObjectUrl); imageObjectUrl = null; }
  }

  function openImageView(filePath) {
    const name = filePath.split('/').pop();
    hideAudioView();
    if (window.updateStatusBar) window.updateStatusBar('');
    editorWrapper.classList.add('active', 'image-mode');
    editorPlaceholder.style.display = 'none';
    // Never keep image bytes in the text buffer: saveFile must not be able
    // to overwrite the file, but the entry keeps the tab across reloads.
    editor.value = '';
    resetEditorMeta('');
    lastSavedContent = '';
    fileContents[filePath] = '';
    savedContents[filePath] = '';
    if (imageObjectUrl) { URL.revokeObjectURL(imageObjectUrl); imageObjectUrl = null; }
    imagePreviewImg.removeAttribute('src');
    imagePreviewInfo.textContent = name + ' — loading…';

    const requested = filePath;
    const project = window.currentProjectPath || '';
    fetch('/api/files/raw?project=' + encodeURIComponent(project) + '&path=' + encodeURIComponent(filePath))
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
      .then(blob => {
        if (currentFile !== requested) return;
        imageObjectUrl = URL.createObjectURL(blob);
        imagePreviewImg.onload = () => {
          if (currentFile !== requested) return;
          const parts = [name];
          if (imagePreviewImg.naturalWidth && imagePreviewImg.naturalHeight) {
            parts.push(imagePreviewImg.naturalWidth + ' × ' + imagePreviewImg.naturalHeight + ' px');
          }
          parts.push(formatBytes(blob.size));
          parts.push(blob.type || 'image');
          imagePreviewInfo.textContent = parts.join('  ·  ');
          resetImgView();
        };
        imagePreviewImg.onerror = () => {
          if (currentFile !== requested) return;
          imagePreviewInfo.textContent = name + ' — failed to load image';
        };
        imagePreviewImg.src = imageObjectUrl;
      })
      .catch(e => {
        if (currentFile !== requested) return;
        imagePreviewInfo.textContent = name + ' — failed to load: ' + e.message;
      });
  }

  function scheduleSave() {
    if (saveTimeout) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
      if (currentFile && !isImagePath(currentFile) && !isAudioPath(currentFile) && fileContents[currentFile] !== editor.value) {
        fileContents[currentFile] = editor.value;
        updateTab(currentFile);
      }
    }, 500);
  }

  // Programmatic edits (find/replace, autocomplete, indent, undo) assign
  // editor.value directly, which does NOT fire an `input` event. Call this so
  // the buffer, line numbers, dirty dot and diagnostics all stay in sync.
  function notifyExternalEdit() {
    if (isImagePath(currentFile) || isAudioPath(currentFile)) return;
    syncLineMeta();
    updateLineNumbers();
    if (window._syntaxHighlight) window._syntaxHighlight.update();
    syncEditorScroll();
    updateCursorPosition();
    if (!currentFile) return;
    fileContents[currentFile] = editor.value;
    updateTab(currentFile);
    scheduleSave();
  }

  function saveFile() {
    if (!currentFile || isImagePath(currentFile) || isAudioPath(currentFile)) return;

    fileContents[currentFile] = editor.value;
    savedContents[currentFile] = editor.value;
    lastSavedContent = editor.value;
    updateTab(currentFile);
    
    fetch('/api/files/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        project: window.currentProjectPath || '',
        path: currentFile,
        content: editor.value
      })
    })
      .then(r => r.json())
      .then(data => {
        if (data.error) {
          addOutput('Save failed: ' + data.error, 'stderr');
        } else {
          addOutput('Saved: ' + currentFile, 'stdout');
          if (window.hotReloadSave) {
            window.hotReloadSave(currentFile);
          }
          if (window.loadProjectSymbols) {
            window.loadProjectSymbols(currentFile, editor.value);
          }
          if (currentFile.endsWith('.tsl')) {
            checkTslSyntax(currentFile, editor.value);
          }
        }
      })
      .catch(e => addOutput('Save failed: ' + e.message, 'stderr'));
  }

  function saveUndoState() {
    syncLineMeta();
    undoStack.push({
      content: editor.value,
      selectionStart: editor.selectionStart,
      selectionEnd: editor.selectionEnd,
      meta: lineMeta.slice(),
      t: Date.now()
    });
    
    // Limit undo stack size
    if (undoStack.length > 100) {
      undoStack.shift();
    }
    
    redoStack = [];
  }

  const savedContents = {};

  function isDirty(filePath) {
    if (!filePath || isImagePath(filePath) || isAudioPath(filePath)) return false;
    const current = (filePath === currentFile) ? editor.value : fileContents[filePath];
    if (current === undefined) return false;
    return current !== (savedContents[filePath] !== undefined ? savedContents[filePath] : current);
  }

  function openFile(filePath, content, opts) {
    if (filePath === currentFile) {
      if (window.onFileActivated && !window._restoringFiles) window.onFileActivated();
      syncStatusBarFile();
      if (!isImagePath(filePath) && !isAudioPath(filePath) && !editor.disabled) editor.focus();
      return;
    }
    // Switch away: stash current buffer first
    if (currentFile && currentFile !== filePath) {
      fileContents[currentFile] = editor.value;
    }
    // Undo/redo are per-file: never let an undo in file B resurrect file A's bytes.
    if (currentFile !== filePath) {
      undoStack = [];
      redoStack = [];
    }
    currentFile = filePath;
    syncStatusBarFile();

    if (isImagePath(filePath)) {
      openImageView(filePath);
      updateTab(filePath);
      if (window.onFileActivated && !window._restoringFiles) window.onFileActivated();
      return;
    }
    if (isAudioPath(filePath)) {
      openAudioView(filePath);
      updateTab(filePath);
      if (window.onFileActivated && !window._restoringFiles) window.onFileActivated();
      return;
    }
    hideImageView();
    hideAudioView();

    if (fileContents[filePath] === undefined) {
      fileContents[filePath] = content || '';
      savedContents[filePath] = content || '';
    }

    editor.value = fileContents[filePath];
    resetEditorMeta(editor.value);
    lastSavedContent = editor.value;
    editor.disabled = false;
    editor.scrollTop = 0;
    editor.scrollLeft = 0;
    editor.setSelectionRange(0, 0);
    editorWrapper.classList.add('active');
    editorPlaceholder.style.display = 'none';
    updateLineNumbers();
    if (window._syntaxHighlight) window._syntaxHighlight.update();
    syncEditorScroll();
    updateCursorPosition();
    updateTab(filePath);
    // Explorer opens keep focus on the tree row (opts.noFocus) so
    // Delete/F2 keep working right after a click; clicking the text
    // itself moves focus into the editor as usual.
    if (!opts || !opts.noFocus) editor.focus();
    if (window.loadProjectSymbols) window.loadProjectSymbols(filePath, editor.value);
    if (window.onFileActivated && !window._restoringFiles) window.onFileActivated();
  }

  function updateTab(filePath) {
    if (!filePath) return;
    // Files inside a folder show their full relative path (./dist/index.html);
    // root files keep the plain name. Any length is allowed.
    const name = filePath.indexOf('/') !== -1 ? './' + filePath : filePath;
    // Key tabs by full path: two files with the same basename must not collide.
    const tabId = 'tab-' + escapeId(filePath);
    let tab = document.getElementById(tabId);
    if (!tab) {
      tab = document.createElement('div');
      tab.id = tabId;
      tab.className = 'editor-tab';
      tab.title = filePath;
      tab.draggable = true;
      tab.innerHTML = '<span class="editor-tab-name">' + name + '</span><span class="editor-tab-close">&times;</span>';
      tab.addEventListener('click', (e) => {
        if (e.target.classList.contains('editor-tab-close')) {
          closeTab(filePath);
          e.stopPropagation();
        } else {
          openFile(filePath);
        }
      });
      editorTabs.appendChild(tab);
    }
    tab.querySelector('.editor-tab-name').textContent = name + (isDirty(filePath) ? ' •' : '');
    document.querySelectorAll('.editor-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    ensureTabVisible(tab);
    if (typeof window.refreshEditorTabsMenu === 'function') window.refreshEditorTabsMenu();
  }

  function ensureTabVisible(tab) {
    if (!tab || !editorTabs) return;
    const left = tab.offsetLeft;
    const right = left + tab.offsetWidth;
    if (left < editorTabs.scrollLeft) editorTabs.scrollLeft = left;
    else if (right > editorTabs.scrollLeft + editorTabs.clientWidth) {
      editorTabs.scrollLeft = Math.max(0, right - editorTabs.clientWidth);
    }
  }

  function closeTab(filePath, force) {
    if (!filePath) return;
    function doClose() {
      const tab = document.getElementById('tab-' + escapeId(filePath));
      if (tab) tab.remove();
      if (typeof window.refreshEditorTabsMenu === 'function') window.refreshEditorTabsMenu();
      delete fileContents[filePath];
      delete savedContents[filePath];
      if (window.dropProjectSymbols) window.dropProjectSymbols(filePath);
      if (currentFile === filePath) {
        currentFile = null;
        syncStatusBarFile();
        undoStack = [];
        redoStack = [];
        editor.value = '';
        resetEditorMeta('');
        editor.disabled = true;
        editorWrapper.classList.remove('active');
        hideImageView();
        hideAudioView();
        editorPlaceholder.style.display = 'flex';
        updateLineNumbers();
        if (window._syntaxHighlight) window._syntaxHighlight.update();
        if (window.updateStatusBar) window.updateStatusBar('');
      }
      if (window.saveUIState) window.saveUIState();
    }

    if (isDirty(filePath) && !force) {
      window.showConfirm('Discard unsaved changes to ' + filePath + '?').then(ok => {
        if (ok) doClose();
      });
    } else {
      doClose();
    }
  }

  function closeAllTabs() {
    const paths = Object.keys(fileContents);
    for (const p of paths) {
      delete fileContents[p];
      delete savedContents[p];
      if (window.dropProjectSymbols) window.dropProjectSymbols(p);
    }
    editorTabs.innerHTML = '';
    currentFile = null;
    syncStatusBarFile();
    undoStack = [];
    redoStack = [];
    editor.value = '';
    resetEditorMeta('');
    editor.disabled = true;
    editorWrapper.classList.remove('active');
    hideImageView();
    hideAudioView();
    editorPlaceholder.style.display = 'flex';
    updateLineNumbers();
    if (window._syntaxHighlight) window._syntaxHighlight.update();
    if (window.updateStatusBar) window.updateStatusBar('');
    if (window.onAllTabsClosed) window.onAllTabsClosed();
  }

  function escapeId(str) {
    return str.replace(/[^a-zA-Z0-9_-]/g, '_');
  }

  function checkTslSyntax(filename, source) {
    if (!window.currentProjectPath) return;
    fetch('/api/tsl/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: window.currentProjectPath, source: source, filename: filename })
    })
      .then(r => r.json())
      .then(data => {
        const diags = data.diagnostics || [];
        if (diags.length === 0) {
          addOutput('Syntax OK: ' + filename, 'stdout');
        } else {
          for (const d of diags) {
            const loc = d.line ? ' (line ' + d.line + (d.column ? ':' + d.column : '') + ')' : '';
            addOutput('Error' + loc + ': ' + d.message, 'stderr');
          }
        }
      })
      .catch(e => addOutput('Syntax check failed: ' + e.message, 'stderr'));
  }

  function highlightLine(num) {
    lineNumbers.querySelectorAll('span.line-num-highlight').forEach(s => s.classList.remove('line-num-highlight'));
    if (num > 0) {
      const span = lineNumbers.querySelector('[data-line="' + num + '"]');
      if (span) span.classList.add('line-num-highlight');
    }
  }

  function highlightMatchLines(nums) {
    lineNumbers.querySelectorAll('span').forEach(s => s.classList.remove('line-num-match'));
    for (const n of nums) {
      const span = lineNumbers.querySelector('[data-line="' + n + '"]');
      if (span) span.classList.add('line-num-match');
    }
  }

  function clearCurrentHighlight() {
    lineNumbers.querySelectorAll('span.line-num-highlight').forEach(s => s.classList.remove('line-num-highlight'));
  }

  function clearLineHighlight() {
    lineNumbers.querySelectorAll('span').forEach(s => {
      s.classList.remove('line-num-highlight');
      s.classList.remove('line-num-match');
    });
  }

  function syncStatusBarFile() {
    if (typeof window.updateStatusBarFile === 'function') window.updateStatusBarFile(currentFile);
  }

  window.editor = {
    get editor() { return editor; },
    get currentFile() { return currentFile; },
    openFile: openFile,
    saveFile: saveFile,
    closeAllTabs: closeAllTabs,
    closeTab: closeTab,
    notifyExternalEdit: notifyExternalEdit,
    undo: undo,
    redo: redo,
    highlightLine: highlightLine,
    highlightMatchLines: highlightMatchLines,
    clearCurrentHighlight: clearCurrentHighlight,
    clearLineHighlight: clearLineHighlight,
    getEditor: () => editor,
    saveUndoState: saveUndoState,
    revealCursor: revealCursor,
    syncScroll: syncEditorScroll,
    updateCursorPosition: updateCursorPosition,
    getCaretCoordinates: getCaretCoordinates,
    getOpenFiles: () => Object.keys(fileContents),
    getFileContent: (p) => fileContents[p],
    isImageFile: isImagePath,
    isAudioFile: isAudioPath,
    getLineMeta: () => lineMeta.slice()
  };
})();
