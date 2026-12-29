// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

(function() {
  function tr(key, fallback, vars) {
    const i18n = window.TmgI18n;
    if (!i18n) return fallback;
    return vars && i18n.format ? i18n.format(key, vars, fallback) : i18n.t(key, fallback);
  }
  const explorerContent = document.getElementById('explorer-content');
  let currentProject = null;
  let contextMenu = null;
  let selectedFolderPath = null;
  const selectedPaths = new Set();
  let savedExpandedFolders = [];

  function showContextMenu(e, item) {
    e.preventDefault();
    e.stopPropagation();

    if (contextMenu) {
      contextMenu.remove();
      contextMenu = null;
    }

    // Right-click on an item outside the current selection: the selection
    // becomes just that item (so Delete never wipes an unrelated selection).
    if (!selectedPaths.has(item.path)) {
      const li = explorerContent.querySelector('[data-path="' + CSS.escape(item.path) + '"]');
      if (li) selectSingle(li, item.path);
      else selectedPaths.clear();
    }

    selectedFolderPath = item.type === 'folder' ? item.path : parentPathOf(item.path);
    highlightSelectedFolder();

    contextMenu = document.createElement('div');
    contextMenu.className = 'context-menu';
    contextMenu.style.left = e.clientX + 'px';
    contextMenu.style.top = e.clientY + 'px';

    const multi = selectedPaths.size > 1;
    // Multi-selection: only Delete is safe to run — Open/Rename act on a
    // single item and misbehave when several are selected.
    const menuItems = multi
      ? [{ label: tr('explorer.deleteItems', 'Delete {count} items', { count: selectedPaths.size }), action: () => deleteSelected() }]
      : [
          { label: tr('explorer.open', 'Open'), action: () => openItem(item) },
          { label: tr('explorer.rename', 'Rename'), action: () => renameItem(item) },
          { label: tr('explorer.delete', 'Delete'), action: () => deleteItem(item) }
        ];

    if (!multi && item.type === 'folder') {
      menuItems.push({ label: tr('explorer.newFile', 'New File'), action: () => showInlineInput('file', item.path) });
      menuItems.push({ label: tr('explorer.newFolder', 'New Folder'), action: () => showInlineInput('folder', item.path) });
    }

    menuItems.forEach(menuItem => {
      const div = document.createElement('div');
      div.className = 'context-menu-item';
      div.textContent = menuItem.label;
      div.addEventListener('click', () => {
        menuItem.action();
        if (contextMenu) {
          contextMenu.remove();
          contextMenu = null;
        }
      });
      contextMenu.appendChild(div);
    });

    document.body.appendChild(contextMenu);

    setTimeout(() => {
      document.addEventListener('click', function handler() {
        if (contextMenu) {
          contextMenu.remove();
          contextMenu = null;
        }
        document.removeEventListener('click', handler);
      });
    }, 0);
  }

  function highlightSelectedFolder() {
    explorerContent.querySelectorAll('.explorer-item').forEach(el => {
      el.classList.remove('selected-folder');
    });
    if (selectedFolderPath) {
      const el = explorerContent.querySelector('[data-path="' + CSS.escape(selectedFolderPath) + '"]');
      if (el) el.classList.add('selected-folder');
    }
  }

  // --- Multi-select ----------------------------------------------------
  function parentPathOf(p) {
    return p.substring(0, p.lastIndexOf('/')) || '';
  }

  function clearSelection() {
    selectedPaths.clear();
    explorerContent.querySelectorAll('.explorer-item.selected').forEach(el => {
      el.classList.remove('selected');
    });
  }

  function selectSingle(li, path) {
    clearSelection();
    selectedPaths.add(path);
    li.classList.add('selected');
    li.focus({ preventScroll: true });
  }

  function toggleSelect(li, path) {
    if (selectedPaths.has(path)) selectedPaths.delete(path);
    else selectedPaths.add(path);
    li.classList.toggle('selected', selectedPaths.has(path));
    li.focus({ preventScroll: true });
  }

  // Ctrl/Cmd + drag = paint selection: every row the pointer passes over
  // joins the multi-selection (rows are only ever added, never removed).
  let paintActive = false;
  let paintStart = null;
  let paintMoved = false;
  let paintClickGuard = 0;

  function paintSelect(li) {
    const path = li && li.dataset ? li.dataset.path : '';
    if (!path || selectedPaths.has(path)) return;
    selectedPaths.add(path);
    li.classList.add('selected');
  }

  explorerContent.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || (!e.ctrlKey && !e.metaKey)) return;
    const row = e.target.closest('.explorer-item-row');
    if (!row) return;
    paintActive = true;
    paintStart = row.parentElement;
    paintMoved = false;
  });

  document.addEventListener('mousemove', (e) => {
    if (!paintActive) return;
    if (e.buttons === 0) {
      // Button was released outside the window - close the session.
      paintActive = false;
      if (paintMoved) paintClickGuard = Date.now();
      paintStart = null;
      return;
    }
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const row = el && el.closest ? el.closest('.explorer-item-row') : null;
    if (!row) return;
    if (!paintMoved) {
      paintMoved = true;
      paintSelect(paintStart);
    }
    paintSelect(row.parentElement);
  });

  document.addEventListener('mouseup', () => {
    if (!paintActive) return;
    paintActive = false;
    if (paintMoved) paintClickGuard = Date.now();
    paintStart = null;
  });

  function openItem(item) {
    if (item.type === 'folder') {
      loadFolder(item.path);
    } else {
      openFile(item.path);
    }
  }

  function openFile(filePath) {
    if (!currentProject) return;

    // Images and WAV files open in their own viewer; the editor fetches the bytes.
    if (window.editor && ((window.editor.isImageFile && window.editor.isImageFile(filePath)) ||
        (window.editor.isAudioFile && window.editor.isAudioFile(filePath)))) {
      window.editor.openFile(filePath, undefined, { noFocus: true });
      if (window.saveUIState) window.saveUIState();
      return;
    }

    fetch('/api/files/read?project=' + encodeURIComponent(currentProject.path) + '&path=' + encodeURIComponent(filePath))
      .then(r => r.json())
      .then(data => {
        if (data.error || data.content === null) {
          addOutput('Failed to read file: ' + (data.error || filePath + ' was not found'), 'stderr');
        } else {
          if (window.editor) window.editor.openFile(filePath, data.content, { noFocus: true });
          if (window.saveUIState) window.saveUIState();
        }
      })
      .catch(e => {
        addOutput('Error reading file: ' + e.message, 'stderr');
      });
  }

  function renameItem(item) {
    if (!currentProject) return;
    const li = explorerContent.querySelector('[data-path="' + CSS.escape(item.path) + '"]');
    const row = li && li.querySelector(':scope > .explorer-item-row');
    if (!row) return;

    const existing = explorerContent.querySelector('.explorer-inline-input');
    if (existing) {
      // This row is already being renamed - keep the field, just refocus.
      if (existing.closest('.explorer-item') === li) {
        const inp = existing.querySelector('input');
        if (inp) inp.focus();
        return;
      }
      closeInlineInput(existing);
    }

    // Swap the row's contents for an inline field - the browser's prompt()
    // is off-limits. The row itself stays, so the rail/tick never break.
    const savedHTML = row.innerHTML;
    row._renameSaved = savedHTML;
    row.innerHTML = '';

    const wrapper = document.createElement('span');
    wrapper.className = 'explorer-inline-input';
    const icon = document.createElement('span');
    icon.className = 'explorer-item-icon';
    icon.innerHTML = item.type === 'folder' ? window.Icons.folder : window.Icons.file;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'explorer-inline-input-field';
    input.value = item.name;
    wrapper.appendChild(icon);
    wrapper.appendChild(input);
    row.appendChild(wrapper);

    // Select the base name so the extension survives typing.
    const dot = item.name.lastIndexOf('.');
    input.setSelectionRange(0, dot > 0 ? dot : item.name.length);
    input.focus();

    // Keep field clicks away from the row handlers: a bubbling click would
    // focus() the row and steal the caret. Clicks on the field's own chrome
    // must not blur it either - only a click genuinely outside closes it.
    wrapper.addEventListener('mousedown', (ev) => {
      if (ev.target !== input) ev.preventDefault();
      ev.stopPropagation();
    });
    wrapper.addEventListener('click', (ev) => ev.stopPropagation());

    let finished = false;
    function finish(commit) {
      if (finished) return;
      finished = true;
      const newName = input.value.trim();
      row.innerHTML = savedHTML;
      delete row._renameSaved;
      if (!commit || !newName || newName === item.name) return;

      const parentPath = item.path.substring(0, item.path.lastIndexOf('/')) || '';
      fetch('/api/files/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: currentProject.path,
          path: item.path,
          name: newName
        })
      })
        .then(r => r.json())
        .then(data => {
          if (data.success) {
            if (parentPath) refreshFolder(parentPath);
            else refreshExplorer();
          } else {
            addOutput('Rename failed: ' + (data.error || 'unknown'), 'stderr');
          }
        })
        .catch(e => {
          addOutput('Error renaming: ' + e.message, 'stderr');
        });
    }

    wrapper._cancel = () => finish(false);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    // Click anywhere outside the field = commit and close the rename.
    input.addEventListener('blur', () => finish(true));
  }

  // Remove an inline input; a rename field restores the row it took over.
  function closeInlineInput(node) {
    if (node._cancel) { node._cancel(); return; }
    const row = node.closest('.explorer-item-row');
    if (row && row._renameSaved !== undefined) {
      row.innerHTML = row._renameSaved;
      delete row._renameSaved;
    } else {
      node.remove();
    }
  }

  // F2: rename the single selected item (multi-selection has no rename).
  function renameSelected() {
    if (selectedPaths.size !== 1) return;
    const p = Array.from(selectedPaths)[0];
    const li = explorerContent.querySelector('[data-path="' + CSS.escape(p) + '"]');
    if (!li) return;
    renameItem({ path: p, name: p.split('/').pop(), type: li.dataset.type });
  }

  function deleteItem(item) {
    deleteItems([item.path]);
  }

  function deleteSelected() {
    if (selectedPaths.size === 0) return;
    deleteItems(Array.from(selectedPaths));
  }

  // Close the editor tab of a deleted file — or of every file inside a
  // deleted folder. force skips the unsaved-changes prompt: the bytes are
  // gone, so there is nothing left to discard.
  function closeTabsForPath(p) {
    if (!window.editor || !window.editor.closeTab) return;
    document.querySelectorAll('.editor-tab').forEach(t => {
      const fp = t.title;
      if (fp && (fp === p || fp.indexOf(p + '/') === 0)) window.editor.closeTab(fp, true);
    });
  }

  function deleteItems(paths) {
    if (!currentProject || paths.length === 0) return;

    // Drop paths nested under another selected path: deleting the parent
    // already removes them (and would report a spurious failure).
    const roots = paths.filter(p => !paths.some(q => q !== p && p.indexOf(q + '/') === 0));
    const label = roots.length === 1 ? roots[0].split('/').pop() : roots.length + ' items';

    window.showConfirm(tr('explorer.deleteConfirm', 'Delete {label}?', { label })).then(ok => {
      if (!ok) return;

      const parents = new Set();
      let remaining = roots.length;
      let failed = 0;

      roots.forEach(p => {
        fetch('/api/files/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            project: currentProject.path,
            path: p
          })
        })
          .then(r => r.json())
          .then(data => {
            if (data.success) {
              parents.add(parentPathOf(p));
              closeTabsForPath(p);
            } else {
              failed++;
              addOutput('Delete failed: ' + p + ' — ' + (data.error || 'unknown'), 'stderr');
            }
          })
          .catch(e => {
            failed++;
            addOutput('Error deleting ' + p + ': ' + e.message, 'stderr');
          })
          .then(() => {
            remaining--;
            if (remaining > 0) return;
            roots.forEach(p => selectedPaths.delete(p));
            if (selectedFolderPath && roots.some(p =>
                selectedFolderPath === p || selectedFolderPath.indexOf(p + '/') === 0)) {
              selectedFolderPath = null;
              highlightSelectedFolder();
            }
            if (failed) addOutput('Failed to delete ' + failed + ' item(s)', 'stderr');
            if (parents.has('')) refreshExplorer();
            else parents.forEach(pp => refreshFolder(pp));
          });
      });
    });
  }

  const SKIP_DIRS = ['TME', 'TSL', 'sound', 'dist'];
  const ALLOWED_FILE_EXTS = ['tsl', 'png', 'wav'];

  function isVisibleEntry(item) {
    if (!item) return false;
    if (item.type === 'folder') {
      return !item.name.startsWith('.') && SKIP_DIRS.indexOf(item.name) === -1;
    }
    const dot = item.name.lastIndexOf('.');
    if (dot < 0) return false;
    return ALLOWED_FILE_EXTS.indexOf(item.name.slice(dot + 1).toLowerCase()) !== -1;
  }

  function compareEntries(a, b) {
    if (a.type === b.type) return a.name.localeCompare(b.name);
    return a.type === 'folder' ? -1 : 1;
  }

  // Build one explorer row (file or folder) with all of its listeners.
  // Shared by the initial render and by the background auto-sync merge.
  function buildItem(item) {
    const li = document.createElement('div');
    li.className = 'explorer-item';
    li.dataset.path = item.path;
    li.dataset.type = item.type;
    li.style.setProperty('--explorer-indent', (item.path.split('/').length - 1) * 18 + 'px');
    // Focusable so the Delete key knows the explorer — not the editor
    // textarea — owns keyboard focus after a multi-select.
    li.tabIndex = -1;
    if (selectedPaths.has(item.path)) li.classList.add('selected');

    // Row wrapper: hover/selected background applies only to this row,
    // never to the children area below it
    const row = document.createElement('div');
    row.className = 'explorer-item-row';

    const expandIcon = document.createElement('span');
    expandIcon.className = 'explorer-item-expand';
    expandIcon.innerHTML = item.type === 'folder' ? window.Icons.boxPlus : '';

    const icon = document.createElement('span');
    icon.className = 'explorer-item-icon';
    icon.innerHTML = getFileIcon(item.name, item.type);

    const name = document.createElement('span');
    name.className = 'explorer-item-name';
    name.textContent = item.name;

    row.appendChild(expandIcon);
    row.appendChild(icon);
    row.appendChild(name);
    li.appendChild(row);

    if (item.type === 'folder') {
      const children = document.createElement('ul');
      children.className = 'explorer-item-children';
      children.style.display = 'none';
      li.appendChild(children);

      li.addEventListener('click', (e) => {
        e.stopPropagation();
        if (Date.now() - paintClickGuard < 300) return;
        // Only a click on this folder's OWN row toggles it.
        // Clicks inside the children area (nested items, gaps) must not
        // bubble up and collapse this folder again.
        if (e.target !== li) {
          const r = e.target.closest('.explorer-item-row');
          if (!r || r.parentElement !== li) return;
        }
        const draft = explorerContent.querySelector('.explorer-inline-input');
        if (draft) closeInlineInput(draft);
        // Ctrl/Cmd+click = add to the multi-selection, no expand toggle.
        if (e.ctrlKey || e.metaKey) {
          toggleSelect(li, item.path);
          return;
        }
        // Straight onto the name = rename in place - never expand/collapse.
        if (e.target.closest('.explorer-item-name')) {
          clearSelection();
          selectedFolderPath = item.path;
          highlightSelectedFolder();
          renameItem(item);
          return;
        }
        clearSelection();
        selectedFolderPath = item.path;
        highlightSelectedFolder();
        toggleDirectory(li, children, item.path);
      });

      li.addEventListener('contextmenu', (e) => {
        e.stopPropagation();
        showContextMenu(e, item);
      });

    } else {
      li.addEventListener('click', (e) => {
        e.stopPropagation();
        if (Date.now() - paintClickGuard < 300) return;
        const draft = explorerContent.querySelector('.explorer-inline-input');
        if (draft) closeInlineInput(draft);
        selectedFolderPath = parentPathOf(item.path);
        highlightSelectedFolder();
        if (e.ctrlKey || e.metaKey) {
          toggleSelect(li, item.path);
          return;
        }
        selectSingle(li, item.path);
        // Straight onto the name = rename in place (first click, not dblclick).
        if (e.target.closest('.explorer-item-name')) renameItem(item);
      });

      li.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        // The first click on the name already opened the rename field.
        if (explorerContent.querySelector('.explorer-inline-input')) return;
        if (e.target.closest('.explorer-item-name')) return;
        openFile(li.dataset.path);
      });

      li.addEventListener('contextmenu', (e) => {
        e.stopPropagation();
        showContextMenu(e, item);
      });
    }
    return li;
  }

  function renderTree(items, parentEl, basePath) {
    items.sort(compareEntries);
    const existingPaths = new Set(Array.from(parentEl.children, child => child.dataset.path));

    items.forEach(item => {
      if (!isVisibleEntry(item)) return;
      item.path = basePath ? basePath + '/' + item.name : item.name;
      if (!existingPaths.has(item.path)) {
        parentEl.appendChild(buildItem(item));
        existingPaths.add(item.path);
      }
    });
  }

  function toggleDirectory(li, children, folderPath) {
    if (li.classList.contains('expanded')) {
      li.classList.remove('expanded');
      children.style.display = 'none';
      li.querySelector('.explorer-item-expand').innerHTML = window.Icons.boxPlus;
      persistExpanded();
      return;
    }
    li.classList.add('expanded');
    children.style.display = 'block';
    li.querySelector('.explorer-item-expand').innerHTML = window.Icons.boxMinus;
    persistExpanded();

    if (!li.dataset.loaded && currentProject) {
      li.dataset.loaded = 'loading';
      const project = currentProject;
      const pathToLoad = folderPath || li.dataset.path;
      fetch('/api/files/list?project=' + encodeURIComponent(currentProject.path) + '&path=' + encodeURIComponent(pathToLoad))
        .then(r => r.json())
        .then(data => {
          if (currentProject !== project || !li.isConnected) return;
          if (data.entries) {
            renderTree(data.entries, children, pathToLoad);
          }
          li.dataset.loaded = '1';
        })
        .catch(e => {
          console.error('Error loading folder:', e);
          delete li.dataset.loaded;
        });
    }
  }

  function loadFolder(folderPath, cb) {
    if (!currentProject) { if (cb) cb(); return; }

    const project = currentProject;
    fetch('/api/files/list?project=' + encodeURIComponent(project.path) + '&path=' + encodeURIComponent(folderPath))
      .then(r => r.json())
      .then(data => {
        if (currentProject !== project) return;
        // A refresh started before a draft must not replace the active field.
        // Auto-sync will reconcile the existing rows without stealing focus.
        if (explorerContent.querySelector('.explorer-inline-input')) { if (cb) cb(); return; }
        if (data.entries) {
          const ul = document.createElement('ul');
          ul.className = 'explorer-tree';
          renderTree(data.entries, ul, folderPath);
          explorerContent.innerHTML = '';
          explorerContent.appendChild(ul);
        }
        if (cb) cb();
      })
      .catch(e => {
        if (currentProject !== project) return;
        // Keep a working tree if one is already on screen; only the
        // initial load falls back to the error placeholder.
        if (!explorerContent.querySelector('.explorer-tree')) {
          explorerContent.innerHTML = '<div class="explorer-empty">Error loading folder</div>';
        }
        console.error('Error loading folder:', e);
        if (cb) cb();
      });
  }

  function refreshExplorer() {
    if (!currentProject) return;
    loadProjectRoot();
  }

  function refreshFolder(folderPath) {
    if (!currentProject) return;
    const folder = explorerContent.querySelector('[data-path="' + CSS.escape(folderPath) + '"]');
    const children = folder && folder.querySelector(':scope > .explorer-item-children');
    if (!children) { refreshExplorer(); return; }
    // Reconcile rows in place: preserve drafts, selection and collapsed state.
    syncFolder(folderPath, children).catch(error => {
      addOutput('Error refreshing folder: ' + error.message, 'stderr');
    });
  }

  function loadProjectRoot(onReady) {
    if (!currentProject) { if (onReady) onReady(); return; }

    // No innerHTML='' here either: the old tree stays until loadFolder
    // swaps in the fresh one, so right-click keeps working mid-refresh.
    loadFolder('', () => restoreExpandedFolders(onReady));
  }

  function loadProject(project, onReady) {
    const draft = explorerContent.querySelector('.explorer-inline-input');
    if (draft) closeInlineInput(draft);
    currentProject = project;
    window.currentProjectPath = project ? project.path : null;
    try {
      if (project) window.TmgJsonState.setItem('tmg-current-project', project.path);
      else window.TmgJsonState.removeItem('tmg-current-project');
    } catch (e) {}
    selectedFolderPath = null;
    clearSelection();
    loadProjectRoot(onReady);
  }

  // --- Per-project expansion memory -------------------------------------
  // The expanded set lives in the DOM; saveUIState() reads it back through
  // getExpandedFolders(). Keep the in-memory copy in sync on every toggle
  // so a later refresh restores exactly what the user last saw.
  function persistExpanded() {
    savedExpandedFolders = getExpandedFolders();
    if (window.saveUIState) window.saveUIState();
  }

  function getExpandedFolders() {
    const paths = [];
    explorerContent.querySelectorAll('.explorer-item.expanded').forEach(el => {
      if (el.dataset.path) paths.push(el.dataset.path);
    });
    return paths;
  }

  function setExpandedFolders(list) {
    savedExpandedFolders = Array.isArray(list) ? list.slice() : [];
  }

  // Wait until a folder's children arrived (or its load failed) so the next
  // level exists in the DOM. Bounded so a hung request can never stall.
  function waitForLoad(li, cb) {
    let tries = 0;
    (function poll() {
      if (li.dataset.loaded === '1') { cb(); return; }
      if (li.dataset.loaded !== 'loading' && tries > 0) { cb(); return; }
      if (++tries > 200) { cb(); return; }
      setTimeout(poll, 20);
    })();
  }

  // Expand one path level by level: children load lazily, so a deeper
  // segment only exists after the previous fetch has finished.
  function expandSegments(segs, idx, done) {
    if (idx >= segs.length) { if (done) done(); return; }
    const path = segs.slice(0, idx + 1).join('/');
    const li = explorerContent.querySelector('[data-path="' + CSS.escape(path) + '"]');
    if (!li) { if (done) done(); return; }
    if (!li.classList.contains('expanded')) {
      const children = li.querySelector('.explorer-item-children');
      if (!children) { if (done) done(); return; }
      toggleDirectory(li, children, path);
    }
    waitForLoad(li, () => expandSegments(segs, idx + 1, done));
  }

  // Re-expand every remembered folder, shallow paths first so nested ones
  // wait for their parents' children to arrive. Removed folders are simply
  // skipped and drop out of the list on the next persist.
  // Optionally reports back (done) once every remembered folder finished
  // expanding — the loading overlay waits on this.
  function restoreExpandedFolders(done) {
    const list = savedExpandedFolders.slice().sort((a, b) => {
      const da = a.split('/').length;
      const db = b.split('/').length;
      return da - db || a.localeCompare(b);
    });
    let i = 0;
    (function next() {
      if (i >= list.length) { if (done) done(); return; }
      expandSegments(list[i++].split('/'), 0, next);
    })();
  }

  // --- Background auto-sync --------------------------------------------
  // In place of the old manual Refresh Explorer menu item, periodically
  // check every loaded folder: files new on disk are added in sorted
  // position and entries whose files are gone are dropped. Collapsed
  // folders fetch fresh when expanded, so they are left alone here.
  let syncRunning = false;

  function autoSyncTick() {
    if (!currentProject || syncRunning || document.hidden) return;
    const rootUl = explorerContent.querySelector(':scope > .explorer-tree');
    if (!rootUl) return;
    syncRunning = true;
    const jobs = [syncFolder('', rootUl)];
    explorerContent.querySelectorAll('.explorer-item[data-loaded="1"]').forEach(li => {
      const ul = li.querySelector(':scope > .explorer-item-children');
      if (ul) jobs.push(syncFolder(li.dataset.path, ul));
    });
    const done = () => { syncRunning = false; };
    Promise.all(jobs).then(done, done);
  }

  function syncFolder(folderPath, ul) {
    const proj = currentProject;
    if (!proj) return Promise.resolve();
    return fetch('/api/files/list?project=' + encodeURIComponent(proj.path) + '&path=' + encodeURIComponent(folderPath))
      .then(r => r.json())
      .then(data => {
        // The DOM may have been rebuilt (project switch, refresh) while
        // this request was in flight — bail out instead of writing stale.
        if (!data.entries || !ul.isConnected) return;
        if (!currentProject || currentProject.path !== proj.path) return;

        const entries = data.entries.filter(isVisibleEntry);
        entries.forEach(it => { it.path = folderPath ? folderPath + '/' + it.name : it.name; });

        const serverPaths = {};
        entries.forEach(it => { serverPaths[it.path] = true; });

        const byPath = {};
        Array.from(ul.children).forEach(el => {
          if (el.classList.contains('explorer-item')) byPath[el.dataset.path] = el;
        });

        // Rows whose files no longer exist are removed
        Object.keys(byPath).forEach(p => {
          if (!serverPaths[p]) {
            byPath[p].remove();
            delete byPath[p];
          }
        });

        // Rows for files new on disk are inserted in sorted position
        const sorted = entries.slice().sort(compareEntries);
        let prev = null;
        sorted.forEach(it => {
          let el = byPath[it.path];
          if (!el) {
            el = buildItem(it);
            ul.insertBefore(el, prev ? prev.nextSibling : ul.firstChild);
            byPath[it.path] = el;
          }
          prev = el;
        });
      });
  }

  function getFileIcon(name, type) {
    if (type === 'folder') return window.Icons.folder;
    return window.Icons.file;
  }

  function closeProject() {
    const draft = explorerContent.querySelector('.explorer-inline-input');
    if (draft) closeInlineInput(draft);
    currentProject = null;
    selectedFolderPath = null;
    clearSelection();
    explorerContent.innerHTML = '<div class="explorer-empty">' + tr('explorer.empty', 'No project opened') + '</div>';
  }

  // Check for new/removed files in every loaded folder while a project is
  // open — replaces the old manual Refresh Explorer menu item.
  setInterval(autoSyncTick, 2500);

  window.refreshExplorer = refreshExplorer;
  window.explorer = {
    loadProject: loadProject,
    closeProject: closeProject,
    getExpandedFolders: getExpandedFolders,
    setExpandedFolders: setExpandedFolders
  };

  function showInlineInput(type, folderPath) {
    if (!currentProject) return;
    const project = currentProject;
    const existing = explorerContent.querySelector('.explorer-inline-input');
    if (existing) closeInlineInput(existing);
    const basePath = folderPath || '';
    let parent = explorerContent.querySelector(':scope > .explorer-tree');
    if (basePath) {
      const folder = explorerContent.querySelector('[data-path="' + CSS.escape(basePath) + '"]');
      parent = folder && folder.querySelector(':scope > .explorer-item-children');
      if (!parent) return;
      // Expand ancestors directly, before inserting the field. Simulated row
      // clicks invoke rename/selection guards and can leave a hidden input.
      const ancestors = [];
      for (let li = folder; li; li = li.parentElement.closest('.explorer-item')) ancestors.unshift(li);
      ancestors.forEach(li => {
        if (!li.classList.contains('expanded')) toggleDirectory(li, li.querySelector(':scope > .explorer-item-children'), li.dataset.path);
      });
    }
    if (!parent) return;

    const wrapper = document.createElement('div');
    wrapper.className = 'explorer-inline-input';
    wrapper.style.setProperty('--explorer-indent', (basePath ? basePath.split('/').length : 0) * 18 + 'px');
    const icon = document.createElement('span');
    icon.className = 'explorer-item-icon';
    icon.innerHTML = type === 'file' ? window.Icons.file : window.Icons.folder;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'explorer-inline-input-field';
    input.placeholder = type === 'file' ? 'filename.tsl' : 'folder name';
    input.setAttribute('aria-label', type === 'file' ? 'New file name' : 'New folder name');
    wrapper.append(icon, input);
    parent.prepend(wrapper);
    let finished = false;

    function finish(commit) {
      if (finished) return;
      const name = input.value.trim();
      if (commit && name && (name === '.' || name === '..' || /[\\/]/.test(name))) {
        input.setCustomValidity('Enter a name without slashes, . or ..');
        input.reportValidity();
        return;
      }
      if (commit && type === 'file' && name && !name.toLowerCase().endsWith('.tsl')) {
        input.setCustomValidity('New files must use the .tsl extension');
        input.reportValidity();
        return;
      }
      finished = true;
      wrapper.remove();
      if (!commit || !name) return;
      const fullPath = basePath ? basePath + '/' + name : name;
      const endpoint = type === 'file' ? '/api/files/create' : '/api/files/folder';
      fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: project.path, path: fullPath })
      })
        .then(async response => {
          const data = await response.json();
          if (!response.ok || !data.success) throw new Error(data.error || 'Could not create ' + type + '.');
          if (currentProject === project && parent.isConnected) return syncFolder(basePath, parent);
        })
        .catch(error => addOutput('Error creating ' + type + ': ' + error.message, 'stderr'));
    }

    wrapper._cancel = () => finish(false);
    wrapper.addEventListener('mousedown', event => {
      if (event.target !== input) event.preventDefault();
      event.stopPropagation();
    });
    wrapper.addEventListener('click', event => event.stopPropagation());
    input.addEventListener('input', () => input.setCustomValidity(''));
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    input.focus();
    wrapper.scrollIntoView({ block: 'nearest' });
  }

  // Click on the empty explorer background clears the multi-selection.
  explorerContent.addEventListener('click', (e) => {
    if (Date.now() - paintClickGuard < 300) return;
    if (e.target === explorerContent || e.target.classList.contains('explorer-tree')) {
      const draft = explorerContent.querySelector('.explorer-inline-input');
      if (draft) closeInlineInput(draft);
      clearSelection();
      selectedFolderPath = null;
      highlightSelectedFolder();
    }
  });

  // Delete/Backspace removes the selection, F2 renames — only while the
  // explorer owns focus. Keys aimed at the editor textarea or any input
  // must keep doing their own job (editing characters, not files).
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (contextMenu || document.querySelector('.modal-overlay')) return;
    if (!currentProject || selectedPaths.size === 0) return;

    if (e.key === 'F2') {
      if (selectedPaths.size !== 1) return;
      e.preventDefault();
      renameSelected();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      deleteSelected();
    }
  });

  // --- Button handlers ---
  document.getElementById('explorer-new-file').addEventListener('click', () => {
    showInlineInput('file', selectedFolderPath || '');
  });
  document.getElementById('explorer-new-folder').addEventListener('click', () => {
    showInlineInput('folder', selectedFolderPath || '');
  });
})();
