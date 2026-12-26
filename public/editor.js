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

  editor.disabled = true;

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
    pendingBeforeInput = {
      content: editor.value,
      selectionStart: editor.selectionStart,
      selectionEnd: editor.selectionEnd,
      t: Date.now()
    };
  });

  editor.addEventListener('input', () => {
    updateLineNumbers();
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

  editor.addEventListener('scroll', () => {
    lineNumbers.scrollTop = editor.scrollTop;
  });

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

  function handleEditorKeydown(e) {
    // Ctrl+S - Save
    if (e.ctrlKey && e.key === 's') {
      e.preventDefault();
      saveFile();
      return;
    }

    // Ctrl+Z - Undo
    if (e.ctrlKey && e.key === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
      return;
    }

    // Ctrl+Y or Ctrl+Shift+Z - Redo
    if ((e.ctrlKey && e.key === 'y') || (e.ctrlKey && e.shiftKey && e.key === 'Z')) {
      e.preventDefault();
      redo();
      return;
    }

    // Ctrl+F - Find
    if (e.ctrlKey && e.key === 'f') {
      e.preventDefault();
      showFindWidget();
      return;
    }

    // Ctrl+[ - Outdent
    if (e.ctrlKey && e.key === '[') {
      e.preventDefault();
      indentSelection(-1);
      return;
    }

    // Ctrl+] - Indent
    if (e.ctrlKey && e.key === ']') {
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
    const lastState = undoStack.pop();
    
    editor.value = lastState.content;
    editor.setSelectionRange(lastState.selectionStart, lastState.selectionEnd);
    
    redoStack.push({
      content: currentContent,
      selectionStart: editor.selectionStart,
      selectionEnd: editor.selectionEnd
    });
    
    notifyExternalEdit();
    editor.focus();
  }

  function redo() {
    if (redoStack.length === 0) return;
    
    const currentContent = editor.value;
    const nextState = redoStack.pop();
    
    editor.value = nextState.content;
    editor.setSelectionRange(nextState.selectionStart, nextState.selectionEnd);
    
    undoStack.push({
      content: currentContent,
      selectionStart: editor.selectionStart,
      selectionEnd: editor.selectionEnd
    });
    
    notifyExternalEdit();
    editor.focus();
  }

  function indentSelection(direction) {
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const value = editor.value;
    
    saveUndoState();
    
    if (start === end) {
      const spaces = '  ';
      editor.value = value.substring(0, start) + spaces + value.substring(start);
      editor.setSelectionRange(start + spaces.length, start + spaces.length);
    } else {
      const lines = value.split('\n');
      let charIndex = 0;
      let startLine = 0;
      let endLine = 0;
      
      for (let i = 0; i < lines.length; i++) {
        if (charIndex <= start && charIndex + lines[i].length >= start) startLine = i;
        if (charIndex <= end && charIndex + lines[i].length >= end) { endLine = i; break; }
        charIndex += lines[i].length + 1;
      }
      
      let totalShift = 0;
      for (let i = startLine; i <= endLine; i++) {
        if (direction > 0) {
          lines[i] = '  ' + lines[i];
          totalShift += 2;
        } else {
          const removed = lines[i].substring(0, 2) === '  ' ? 2 : 0;
          lines[i] = lines[i].substring(removed);
          totalShift -= removed;
        }
      }
      
      editor.value = lines.join('\n');
      editor.setSelectionRange(start + (direction > 0 ? totalShift : 0), end + totalShift);
    }
    
    notifyExternalEdit();
    editor.focus();
  }

  function insertNewLine() {
    const pos = editor.selectionStart;
    const value = editor.value;
    const lineInfo = getCurrentLineInfo(value, pos);
    const currentIndent = lineInfo.text.match(/^(\s*)/)[1];
    
    saveUndoState();
    
    const insertion = '\n' + currentIndent;
    editor.value = value.substring(0, pos) + insertion + value.substring(pos);
    editor.setSelectionRange(pos + insertion.length, pos + insertion.length);
    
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
    const lines = editor.value.split('\n').length;
    const digits = String(lines).length;
    lineNumbers.style.width = (Math.max(digits * 8 + 12, 28)) + 'px';
    const nums = [];
    for (let i = 1; i <= lines; i++) nums.push('<span data-line="' + i + '">' + i + '</span>');
    lineNumbers.innerHTML = nums.join('\n');
  }

  function updateCursorPosition() {
    const pos = editor.selectionStart;
    const value = editor.value;
    const line = value.substring(0, pos).split('\n').length;
    const column = pos - value.lastIndexOf('\n', pos - 1) + 1;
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
    editorWrapper.classList.add('active', 'audio-mode');
    editorPlaceholder.style.display = 'none';
    editor.value = '';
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
    editorWrapper.classList.add('active', 'image-mode');
    editorPlaceholder.style.display = 'none';
    // Never keep image bytes in the text buffer: saveFile must not be able
    // to overwrite the file, but the entry keeps the tab across reloads.
    editor.value = '';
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
    updateLineNumbers();
    if (window._syntaxHighlight) window._syntaxHighlight.update();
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
    undoStack.push({
      content: editor.value,
      selectionStart: editor.selectionStart,
      selectionEnd: editor.selectionEnd,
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
    lastSavedContent = editor.value;
    editor.disabled = false;
    editorWrapper.classList.add('active');
    editorPlaceholder.style.display = 'none';
    updateLineNumbers();
    if (window._syntaxHighlight) window._syntaxHighlight.update();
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
  }

  function closeTab(filePath, force) {
    if (!filePath) return;
    function doClose() {
      const tab = document.getElementById('tab-' + escapeId(filePath));
      if (tab) tab.remove();
      delete fileContents[filePath];
      delete savedContents[filePath];
      if (window.dropProjectSymbols) window.dropProjectSymbols(filePath);
      if (currentFile === filePath) {
        currentFile = null;
        undoStack = [];
        redoStack = [];
        editor.value = '';
        editor.disabled = true;
        editorWrapper.classList.remove('active');
        hideImageView();
        hideAudioView();
        editorPlaceholder.style.display = 'flex';
        updateLineNumbers();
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
    undoStack = [];
    redoStack = [];
    editor.value = '';
    editor.disabled = true;
    editorWrapper.classList.remove('active');
    hideImageView();
    hideAudioView();
    editorPlaceholder.style.display = 'flex';
    updateLineNumbers();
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
    getOpenFiles: () => Object.keys(fileContents),
    getFileContent: (p) => fileContents[p],
    isImageFile: isImagePath,
    isAudioFile: isAudioPath
  };
})();
