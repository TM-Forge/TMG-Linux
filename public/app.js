// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

function tr(key, fallback, vars) {
  const i18n = window.TmgI18n;
  if (!i18n) return fallback;
  return vars && i18n.format ? i18n.format(key, vars, fallback) : i18n.t(key, fallback);
}

function showConfirm(message) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal" style="max-width:400px;">' +
        '<div class="modal-header"><span class="modal-title">' + tr('dialog.confirm', 'Confirm') + '</span></div>' +
        '<div class="modal-body"><p style="color:var(--text-primary);font-size:13px;">' + message + '</p></div>' +
        '<div class="modal-footer">' +
          '<button class="modal-btn modal-close-btn" id="confirm-no">' + tr('dialog.cancel', 'Cancel') + '</button>' +
          '<button class="modal-btn primary" id="confirm-yes">' + tr('dialog.ok', 'OK') + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(overlay);
    overlay.querySelector('#confirm-no').addEventListener('click', () => { overlay.remove(); resolve(false); });
    overlay.querySelector('#confirm-yes').addEventListener('click', () => { overlay.remove(); resolve(true); });
    overlay.addEventListener('click', (e) => { if (e.target === overlay) { overlay.remove(); resolve(false); } });
  });
}

window.showConfirm = showConfirm;

function showExportDoneDialog(result) {
  if (!result || !result.directory) return;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'export-done-overlay';

  const modal = document.createElement('div');
  modal.className = 'modal export-done-modal';
  modal.style.maxWidth = '780px';

  const header = document.createElement('div');
  header.className = 'modal-header';
  const title = document.createElement('span');
  title.className = 'modal-title';
  title.textContent = tr('exportDone.title', 'Export complete');
  const closeX = document.createElement('button');
  closeX.className = 'modal-close';
  closeX.setAttribute('aria-label', tr('exportDone.close', 'Close'));
  closeX.innerHTML = '&times;';
  header.appendChild(title);
  header.appendChild(closeX);

  const body = document.createElement('div');
  body.className = 'modal-body';
  const addRow = (labelKey, labelFallback, value, mono) => {
    if (!value) return;
    const row = document.createElement('div');
    row.style.cssText = 'margin-bottom:10px;';
    const label = document.createElement('div');
    label.style.cssText = 'color:var(--text-secondary);font-size:11px;margin-bottom:3px;';
    label.textContent = tr(labelKey, labelFallback);
    const val = document.createElement('div');
    val.style.cssText = 'color:var(--text-primary);font-size:12px;word-break:break-all;' + (mono ? 'font-family:monospace;' : '');
    val.textContent = value;
    row.appendChild(label);
    row.appendChild(val);
    body.appendChild(row);
  };
  addRow('exportDone.location', 'Exported to', result.directory, true);
  addRow('exportDone.archive', 'Archive', result.archive, true);
  addRow('exportDone.executable', 'File', result.executable, true);
  const hint = document.createElement('div');
  hint.style.cssText = 'color:var(--text-secondary);font-size:12px;margin-top:4px;';
  hint.textContent = tr('exportDone.hint', 'Click Open Folder to show the exported files in your file manager.');
  body.appendChild(hint);
  const status = document.createElement('div');
  status.style.cssText = 'color:var(--text-muted);font-size:11px;margin-top:6px;min-height:16px;';
  body.appendChild(status);

  const footer = document.createElement('div');
  footer.className = 'modal-footer';
  const closeBtn = document.createElement('button');
  closeBtn.className = 'modal-btn modal-close-btn';
  closeBtn.id = 'export-done-close';
  closeBtn.textContent = tr('exportDone.close', 'Close');
  const openBtn = document.createElement('button');
  openBtn.className = 'modal-btn primary';
  openBtn.id = 'export-open-folder';
  openBtn.textContent = tr('exportDone.openFolder', 'Open Folder');
  footer.appendChild(closeBtn);
  footer.appendChild(openBtn);

  modal.appendChild(header);
  modal.appendChild(body);
  modal.appendChild(footer);
  overlay.appendChild(modal);
  document.body.appendChild(overlay);

  const close = () => overlay.remove();
  closeX.addEventListener('click', close);
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  openBtn.addEventListener('click', () => {
    if (!window.currentProjectPath) return;
    openBtn.disabled = true;
    status.textContent = tr('exportDone.opening', 'Opening folder…');
    fetch('/api/reveal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: window.currentProjectPath, path: result.directory })
    })
      .then(r => r.json().then(data => ({ ok: r.ok, data })))
      .then(({ ok, data }) => {
        openBtn.disabled = false;
        if (!ok || data.error) {
          status.textContent = tr('exportDone.openFailed', 'Could not open folder: {message}', { message: (data && data.error) || 'error' });
        } else {
          status.textContent = tr('exportDone.opened', 'Opened in file manager');
        }
      })
      .catch(error => {
        openBtn.disabled = false;
        status.textContent = tr('exportDone.openFailed', 'Could not open folder: {message}', { message: error.message });
      });
  });
  openBtn.focus();
}


document.addEventListener('DOMContentLoaded', async () => {
  try { await window.TmgJsonState.ready; }
  catch (error) { showErrorOverlay('App State', 'Could not load app settings: ' + error.message); return; }
  try { await window.TmgI18n?.ready; } catch (error) { /* keep English fallback */ }
  window.addEventListener('tmg-json-state-error', event => addOutput('Could not save app settings: ' + event.detail, 'stderr'));
  window.addEventListener('tmg-language-change', () => {
    if (window.TmgI18n) window.TmgI18n.apply(document);
    if (window.refreshPreviewTabLabel) window.refreshPreviewTabLabel();
    updateStatusBarPath();
  });
  window.saveUIState = saveUIState;
  initMenu();
  initResize();
  initBottomTabs();
  initHotReloadToggle();
  initFindWidget();
  initFindReplace();
  initContextMenu();
  initKeyboardShortcuts();
  initRightPanelTabs();
  initConsoleCapture();
  initDocsView();
  initPreviewTab();
  initUiTooltips();
  initStatusBarClock();

  const editor = document.getElementById('code-editor');
  const overlay = document.getElementById('syntax-overlay');
  if (editor && overlay) {
    window._syntaxHighlight = TSLHighlight.init(editor, overlay);
  }

  restoreUIState();
  purgeUIStates();

  const startOpenBtn = document.getElementById('start-open-project');
  if (startOpenBtn) startOpenBtn.addEventListener('click', () => openProjectDialog());
  const startNewBtn = document.getElementById('start-new-project');
  if (startNewBtn) startNewBtn.addEventListener('click', () => showNewProjectModal());

  updateStatusBarPath();

  // Tools embedded in this window read window.parent.currentProjectPath to
  // learn the open project. Declare it up front so "nothing open" is an
  // explicit value rather than a missing property.
  if (!('currentProjectPath' in window)) window.currentProjectPath = null;
  const savedProject = window.TmgJsonState.getItem('tmg-current-project');
  if (savedProject) {
    // Same blocking loading card as New Project: it closes only after the
    // tree, remembered folders, tabs and UI state are fully loaded.
    showCreatingOverlay('Opening Project', 3);
    enqueueStep('Restoring last session...');
    fetch('/api/project/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: savedProject })
    })
      .then(r => r.json().then(d => ({ ok: r.ok, data: d })))
      .then(({ ok, data }) => {
        if (ok && !data.error && window.explorer) {
          addOutput('Project restored: ' + data.name + ' (' + data.path + ')', 'info');
          enqueueStep('Loading ' + data.name + '...');
          loadProjectFully(data, () => {
            // Same paced finale as New Project: the last message holds its
            // full display time before the overlay closes.
            enqueueStep('Project ready.');
            whenStepsDrained(() => completeCreatingOverlay());
          });
          updateStatusBarPath();
        } else {
          closeCreatingOverlay();
          addOutput('Project not found: ' + savedProject, 'error');
          showProjectNotFound(savedProject);
        }
      })
      .catch(() => {
        closeCreatingOverlay();
        addOutput('Project not found: ' + savedProject, 'error');
        showProjectNotFound(savedProject);
      });
  }
});

// The one blocking alert card (Project Not Found, create failures, ...).
// Full opaque page background — the card sits on the start screen as-is —
// and closes only via the OK button: a backdrop click never dismisses it.
function showAlertOverlay(title, message, hint) {
  let overlay = document.getElementById('alert-overlay');
  if (overlay) overlay.remove();

  overlay = document.createElement('div');
  overlay.id = 'alert-overlay';
  overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:var(--bg-primary);z-index:9999;display:flex;align-items:center;justify-content:center;';

  const box = document.createElement('div');
  box.style.cssText = 'background:var(--bg-secondary);border:1px solid var(--border-dark);padding:24px 32px;max-width:500px;text-align:center;font-family:Kanit,sans-serif;';

  const icon = document.createElement('div');
  icon.innerHTML = '<svg width="52" height="52" viewBox="0 0 32 32" fill="none" stroke="#f44747" stroke-width="2" stroke-linejoin="miter"><path d="M16 4 L30 28 H2 Z"/><path d="M16 13 v7"/><rect x="15" y="23" width="2" height="2" fill="#f44747" stroke="none"/></svg>';
  icon.style.cssText = 'margin-bottom:12px;line-height:0;';

  const titleEl = document.createElement('div');
  titleEl.style.cssText = 'color:#f44747;font-size:16px;font-weight:bold;margin-bottom:8px;';
  titleEl.textContent = title;

  const desc = document.createElement('div');
  desc.style.cssText = 'color:var(--text-secondary);font-size:12px;margin-bottom:' + (hint ? '4px' : '16px') + ';word-break:break-all;';
  desc.textContent = message;

  const btn = document.createElement('button');
  btn.textContent = tr('dialog.ok', 'OK');
  // Same look as the Open Project / New Project start-screen buttons
  btn.className = 'start-btn';
  btn.style.cssText = 'text-align:center;padding:8px 40px;width:auto;';
  btn.addEventListener('click', () => overlay.remove());

  box.appendChild(icon);
  box.appendChild(titleEl);
  box.appendChild(desc);
  if (hint) {
    const msg = document.createElement('div');
    msg.style.cssText = 'color:var(--text-muted);font-size:11px;margin-bottom:16px;';
    msg.textContent = hint;
    box.appendChild(msg);
  }
  box.appendChild(btn);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  btn.focus();
}

function showProjectNotFound(projectPath) {
  // Folder is gone: forget it completely — the Recent Projects entry, the
  // saved UI state and the current-project pointer all point at a path
  // that no longer exists, so the dead folder must not come back on the
  // next start or in the next Open Project list.
  if (projectPath) {
    removeUIState(projectPath);
    removeFromRecent(projectPath);
  }
  showAlertOverlay('Project Not Found', projectPath, 'This project folder no longer exists or has been moved.');
}

// Blocking error card for failures whose message would otherwise land only
// in the Output log, which the start screen (z-index 1400) covers.
function showErrorOverlay(title, message) {
  showAlertOverlay(title, message, null);
}

function postSSE(url, body, onMessage, onDone, onError) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 120000);
  let settled = false;
  const doneOnce = (fn, arg) => {
    if (settled) return;
    settled = true;
    clearTimeout(timeoutId);
    if (fn) fn(arg);
  };

  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
    signal: controller.signal
  })
    .then(response => {
      const contentType = response.headers.get('Content-Type') || '';
      // Server returns plain JSON (not SSE) on validation errors -> surface immediately
      if (!response.ok || contentType.indexOf('text/event-stream') === -1) {
        return response.text().then(text => {
          let parsed = null;
          try { parsed = text ? JSON.parse(text) : null; } catch (e) { /* plain text */ }
          const message = (parsed && (parsed.error || parsed.message)) || text || ('Request failed: ' + response.status);
          if (onMessage) onMessage({ type: 'error', data: message });
          if (onMessage) onMessage({ type: 'end', data: JSON.stringify({ success: false }) });
          doneOnce(onDone);
        });
      }
      if (!response.body || !response.body.getReader) {
        throw new Error('Streaming not supported by this browser');
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      function read() {
        reader.read().then(({ done, value }) => {
          if (done) {
            doneOnce(onDone);
            return;
          }

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const data = line.substring(6);
              try {
                const parsed = JSON.parse(data);
                if (onMessage) onMessage(parsed);
              } catch (e) {
                // ignore parse errors
              }
            }
          }

          read();
        }).catch(err => {
          if (err && err.name === 'AbortError') {
            doneOnce(onDone);
          } else if (onError) {
            doneOnce(() => onError(err));
          } else {
            doneOnce(onDone);
          }
        });
      }

      read();
    })
    .catch(err => {
      if (err && err.name === 'AbortError') {
        if (onMessage) onMessage({ type: 'error', data: 'Request timed out' });
        if (onMessage) onMessage({ type: 'end', data: JSON.stringify({ success: false }) });
        doneOnce(onDone);
      } else if (onError) {
        doneOnce(() => onError(err));
      } else {
        doneOnce(onDone);
      }
    });

  return controller;
}

// Sidebar / bottom panel collapse. Panel and resize handle always move
// together: a hidden panel never leaves a dead handle behind. The View
// menu (Ctrl+B) is the only way to bring it back.
function setRightPanelHidden(hidden) {
  const panel = document.getElementById('right-panel');
  const handle = document.getElementById('editor-resize');
  if (panel) panel.classList.toggle('hidden', hidden);
  if (handle) handle.classList.toggle('hidden', hidden);
  saveUIState();
}

function toggleRightPanel() {
  const panel = document.getElementById('right-panel');
  if (!panel) return;
  setRightPanelHidden(!panel.classList.contains('hidden'));
}

function setBottomPanelHidden(hidden) {
  const panel = document.getElementById('bottom-panel');
  const handle = document.getElementById('bottom-resize');
  if (panel) panel.classList.toggle('hidden', hidden);
  if (handle) handle.classList.toggle('hidden', hidden);
  saveUIState();
}

function toggleBottomPanel() {
  const panel = document.getElementById('bottom-panel');
  if (!panel) return;
  setBottomPanelHidden(!panel.classList.contains('hidden'));
}

function initResize() {
  const resizers = document.querySelectorAll('.resize-handle');
  resizers.forEach(resizer => {
    const isHorizontal = resizer.classList.contains('resize-handle-horizontal');

    resizer.addEventListener('mousedown', (e) => {
      e.preventDefault();

      let target, dragRightIncreases;
      if (isHorizontal) {
        target = resizer.nextElementSibling;
        dragRightIncreases = false;
      } else {
        target = resizer.nextElementSibling;
      }

      if (!target) return;

      const startClient = isHorizontal ? e.clientX : e.clientY;
      const startSize = isHorizontal ? target.offsetWidth : target.offsetHeight;

      const onMouseMove = (e) => {
        const current = isHorizontal ? e.clientX : e.clientY;
        const delta = current - startClient;
        if (isHorizontal) {
          const newWidth = dragRightIncreases ? startSize + delta : startSize - delta;
          const maxW = window.innerWidth * 0.6;
          const clamped = Math.max(380, Math.min(maxW, newWidth));
          target.style.width = clamped + 'px';
        } else {
          const newHeight = startSize - delta;
          const clamped = Math.max(180, Math.min(window.innerHeight * 0.7, newHeight));
          target.style.height = clamped + 'px';
        }
      };
      // While the cursor is over a tool/preview iframe its own document
      // would take the events and the drag would stall mid-way; body.is-resizing
      // parks those iframes (pointer-events:none) until the drag ends, and
      // the window blur listener releases the drag if the pointer leaves
      // the window entirely.
      const endDrag = () => {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', endDrag);
        window.removeEventListener('blur', endDrag);
        document.body.classList.remove('is-resizing');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        saveUIState();
      };
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', endDrag);
      window.addEventListener('blur', endDrag);
      document.body.classList.add('is-resizing');
      document.body.style.cursor = isHorizontal ? 'col-resize' : 'row-resize';
      document.body.style.userSelect = 'none';
    });
  });
}

let activeMenu = null;

function initMenu() {
  const menuItems = document.querySelectorAll('.menu-item');
  const dropdowns = document.querySelectorAll('.dropdown-menu');
  const dropdownItems = document.querySelectorAll('.dropdown-item');
  const menubar = document.getElementById('menubar');

  // Hover-open: showing a dropdown needs no click.
  // Closing: leave the top bar (and not land on a dropdown) = close right away.
  let menuCloseTimer = null;
  const cancelMenuClose = () => clearTimeout(menuCloseTimer);
  const scheduleMenuClose = () => {
    clearTimeout(menuCloseTimer);
    menuCloseTimer = setTimeout(closeAllMenus, 100);
  };

  menuItems.forEach(item => {
    item.addEventListener('mouseenter', () => {
      cancelMenuClose();
      const menuName = item.dataset.menu;
      if (menuName !== activeMenu) {
        toggleMenu(menuName);
      }
    });

    // Hover-only menus: clicking a top bar menu title does nothing
    // (dropdown items inside keep working normally)
    item.addEventListener('click', (e) => {
      e.stopPropagation();
    });
  });

  if (menubar) {
    menubar.addEventListener('mouseenter', cancelMenuClose);
    menubar.addEventListener('mouseleave', (e) => {
      // Pointer moved into a dropdown → keep it open; anywhere else → close
      const to = e.relatedTarget;
      if (to && to.closest && to.closest('.dropdown-menu')) {
        cancelMenuClose();
        return;
      }
      scheduleMenuClose();
    });
  }
  dropdowns.forEach(dd => {
    dd.addEventListener('mouseenter', cancelMenuClose);
    dd.addEventListener('mouseleave', (e) => {
      const to = e.relatedTarget;
      if (to && to.closest && (to.closest('#menubar') || to.closest('.dropdown-menu'))) {
        cancelMenuClose();
        return;
      }
      scheduleMenuClose();
    });
  });

  dropdownItems.forEach(item => {
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      const action = item.dataset.action;
      handleMenuAction(action);
      closeAllMenus();
    });
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-item') && !e.target.closest('.dropdown-menu')) {
      closeAllMenus();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllMenus();
    }
  });
}

function toggleMenu(menuName) {
  const dropdown = document.getElementById('dropdown-' + menuName);
  if (!dropdown) return;

  if (activeMenu === menuName) {
    closeAllMenus();
    return;
  }

  closeAllMenus();

  const menuItem = document.querySelector('.menu-item[data-menu="' + menuName + '"]');
  if (menuItem) {
    const rect = menuItem.getBoundingClientRect();
    let left = rect.left;
    let top = rect.bottom;
    dropdown.style.left = '0px';
    dropdown.style.top = '0px';
    dropdown.style.display = 'block';
    const ddRect = dropdown.getBoundingClientRect();
    if (left + ddRect.width > window.innerWidth) {
      left = window.innerWidth - ddRect.width - 4;
    }
    if (left < 0) left = 4;
    if (top + ddRect.height > window.innerHeight) {
      top = rect.top - ddRect.height;
    }
    dropdown.style.left = left + 'px';
    dropdown.style.top = top + 'px';
  }

  activeMenu = menuName;

  document.querySelectorAll('.menu-item').forEach(item => {
    item.classList.toggle('active', item.dataset.menu === menuName);
  });
}

function closeAllMenus() {
  document.querySelectorAll('.dropdown-menu').forEach(menu => {
    menu.style.display = 'none';
  });
  document.querySelectorAll('.menu-item').forEach(item => {
    item.classList.remove('active');
  });
  activeMenu = null;
}

function handleMenuAction(action) {
  switch (action) {
    case 'new-project':
      showNewProjectModal();
      break;
    case 'open-project':
      openProjectDialog();
      break;
    case 'project-settings':
      window.TmgProjectSettings.open();
      break;
    case 'app-settings':
      window.TmgSettings.open();
      break;
    case 'github-push':
      showGithubDialog();
      break;
    case 'save-file':
      saveFile();
      break;
    case 'undo':
      if (window.editor && window.editor.undo) window.editor.undo();
      break;
    case 'redo':
      if (window.editor && window.editor.redo) window.editor.redo();
      break;
    case 'find':
      showFindWidget();
      break;
    case 'replace':
      showFindWidget(true);
      break;
    case 'run':
      runGame();
      break;
    case 'stop':
      stopGame();
      break;
    case 'restart':
      restartGame();
      break;
    case 'build':
      buildProject();
      break;
    case 'export-windows':
      exportGame('windows');
      break;
    case 'export-linux':
      exportGame('linux');
      break;
    case 'export-html':
      exportGame('web');
      break;
    case 'export-native-windows':
      exportNativeGame('windows');
      break;
    case 'export-native-linux':
      exportNativeGame('linux');
      break;
    case 'export-native-android':
      exportNativeGame('android');
      break;
    case 'close-project':
      closeProject();
      break;
    case 'about':
      showAboutModal();
      break;
    case 'toggle-sidebar':
      toggleRightPanel();
      break;
    case 'toggle-bottom':
      toggleBottomPanel();
      break;
    case 'toggle-preview':
      if (window.togglePreviewTab) window.togglePreviewTab();
      break;
    case 'docs-tsl':
    case 'docs-tme':
    case 'docs-api':
    case 'docs-usage':
    case 'docs-tool-pixel':
    case 'docs-tool-map':
    case 'docs-tool-tileset':
    case 'docs-tool-sound':
    case 'docs-sound':
      // opening/closing docs is bound directly in initDocsView
      break;
    default:
      console.log('Unknown action:', action);
  }
}

function readGithubSettings(project) {
  if (!project) return {};
  try {
    const all = JSON.parse(window.TmgJsonState.getItem('tmg-github-settings') || '{}');
    const entry = all && all[project];
    return entry && typeof entry === 'object' ? entry : {};
  } catch (error) {
    return {};
  }
}

function saveGithubSettings(project, url, message) {
  if (!project) return;
  try {
    let all = {};
    try { all = JSON.parse(window.TmgJsonState.getItem('tmg-github-settings') || '{}') || {}; } catch (error) { all = {}; }
    all[project] = { url: String(url || ''), message: String(message || '') };
    window.TmgJsonState.setItem('tmg-github-settings', JSON.stringify(all));
  } catch (error) {}
}

function showGithubDialog() {
  if (document.getElementById('github-overlay')) return;
  const project = window.currentProjectPath || null;
  const overlay = document.createElement('div');
  overlay.id = 'github-overlay';
  overlay.className = 'modal-overlay clear';
  overlay.innerHTML =
    '<div class="modal github-modal" role="dialog" aria-modal="true" aria-label="' + tr('github.title', 'Push to GitHub') + '">' +
      '<div class="modal-header github-header">' +
        '<button type="button" class="modal-btn github-back" id="github-back">&#8592; ' + tr('github.back', 'Back') + '</button>' +
        '<span class="modal-title">' + tr('github.title', 'Push to GitHub') + '</span>' +
      '</div>' +
      '<div class="modal-body">' +
        '<div class="github-field"><label for="github-url">' + tr('github.repo', 'Repository URL') + '</label>' +
          '<input id="github-url" class="find-input" type="text" spellcheck="false" autocomplete="off" placeholder="https://github.com/owner/repo"></div>' +
        '<div class="github-field"><label for="github-key">' + tr('github.token', 'Access Key') + '</label>' +
          '<input id="github-key" class="find-input" type="password" spellcheck="false" autocomplete="off" placeholder="ghp_… or github_pat_…"></div>' +
        '<div class="github-field"><label for="github-commit">' + tr('github.commit', 'Commit message') + '</label>' +
          '<input id="github-commit" class="find-input" type="text" spellcheck="false" autocomplete="off" placeholder="Update from TMG"></div>' +
        '<div id="github-status" class="github-status" role="status"></div>' +
      '</div>' +
      '<div class="modal-footer"><button type="button" class="modal-btn" id="github-revert">' + tr('github.revert', 'Revert Last Commit') + '</button><button type="button" class="modal-btn primary" id="github-push">' + tr('github.push', 'Push') + '</button></div>' +
    '</div>';
  document.body.appendChild(overlay);

  const urlInput = overlay.querySelector('#github-url');
  const keyInput = overlay.querySelector('#github-key');
  const commitInput = overlay.querySelector('#github-commit');
  const statusEl = overlay.querySelector('#github-status');
  const pushBtn = overlay.querySelector('#github-push');
  const revertBtn = overlay.querySelector('#github-revert');
  const backBtn = overlay.querySelector('#github-back');
  const saved = readGithubSettings(project);
  urlInput.value = saved.url || '';
  commitInput.value = saved.message || 'Update from TMG';
  let pushing = false;
  let reverting = false;

  function setStatus(text, cls) {
    statusEl.textContent = text || '';
    statusEl.className = 'github-status' + (cls ? ' ' + cls : '');
  }
  function syncControls() {
    const busy = pushing || reverting;
    const disabled = busy || !project;
    urlInput.disabled = disabled;
    keyInput.disabled = disabled;
    commitInput.disabled = disabled;
    pushBtn.disabled = disabled;
    revertBtn.disabled = disabled;
    backBtn.disabled = busy;
  }
  function closeDialog() {
    if (pushing || reverting) return;
    if (project) saveGithubSettings(project, urlInput.value.trim(), commitInput.value.trim());
    document.removeEventListener('keydown', onKey);
    overlay.remove();
  }
  function onKey(event) {
    if (event.key === 'Escape') closeDialog();
  }
  document.addEventListener('keydown', onKey);
  backBtn.addEventListener('click', closeDialog);
  syncControls();

  if (!project) {
    setStatus('Open a project before pushing to GitHub.', 'error');
  } else {
    fetch('/api/github/info?project=' + encodeURIComponent(project))
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (!data || !overlay.isConnected) return;
        if (!urlInput.value && data.url) urlInput.value = data.url;
        if (!statusEl.textContent) {
          if (data.gitAvailable === false) setStatus('Git is not installed on this machine.', 'error');
          else if (data.branch) setStatus('Repository branch: ' + data.branch);
        }
      })
      .catch(() => {});
  }

  pushBtn.addEventListener('click', async () => {
    if (!project || pushing) return;
    const url = urlInput.value.trim();
    const key = keyInput.value.trim();
    const message = commitInput.value.trim();
    if (!url) { setStatus('Enter the repository URL.', 'error'); urlInput.focus(); return; }
    if (!message) { setStatus('Enter a commit message.', 'error'); commitInput.focus(); return; }
    if (!/^file:/i.test(url) && !key) { setStatus('Enter the access key for this repository.', 'error'); keyInput.focus(); return; }
    pushing = true;
    syncControls();
    pushBtn.textContent = tr('github.pushing', 'Pushing…');
    setStatus('Pushing to GitHub…');
    try {
      const response = await fetch('/api/github/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project, url, key, message }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.error || ('Push failed (' + response.status + ')'));
      saveGithubSettings(project, url, message);
      keyInput.value = '';
      const branch = data.branch ? ' · branch ' + data.branch : '';
      const commit = data.commit ? ' · ' + data.commit : '';
      const suffix = data.committed === false ? ' (no new changes)' : '';
      setStatus('Pushed to ' + (data.url || url) + branch + commit + suffix, 'success');
      if (typeof addOutput === 'function') addOutput('GitHub push: ' + (data.url || url) + branch + commit, 'info');
    } catch (error) {
      setStatus('Push failed: ' + error.message, 'error');
    } finally {
      pushing = false;
      pushBtn.textContent = tr('github.push', 'Push');
      syncControls();
    }
  });

  revertBtn.addEventListener('click', async () => {
    if (!project || pushing || reverting) return;
    reverting = true;
    syncControls();
    revertBtn.textContent = tr('github.reverting', 'Reverting…');
    setStatus(tr('github.revertingStatus', 'Reverting last commit…'));
    try {
      const response = await fetch('/api/github/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.error || ('Revert failed (' + response.status + ')'));
      setStatus(tr('github.reverted', 'Reverted {old} as new commit {commit}. Press Push to publish.', { old: data.reverted, commit: data.commit }), 'success');
      if (typeof addOutput === 'function') addOutput('GitHub revert: ' + data.reverted + ' -> ' + data.commit, 'info');
    } catch (error) {
      setStatus(tr('github.revertFailed', 'Revert failed: {message}', { message: error.message }), 'error');
    } finally {
      reverting = false;
      revertBtn.textContent = tr('github.revert', 'Revert Last Commit');
      syncControls();
    }
  });

  window.TmgGithubDialog = { close: closeDialog };
}

function showNewProjectModal() {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay clear';
  overlay.innerHTML = '<div class="modal"><div class="modal-header"><span class="modal-title">' + tr('dialog.newProject', 'New Project') + '</span><button class="modal-close" aria-label="' + tr('dialog.close', 'Close') + '">&times;</button></div><div class="modal-body"><div style="margin-bottom:12px;"><label style="display:block;margin-bottom:4px;color:var(--text-secondary);font-size:12px;">' + tr('dialog.projectName', 'Project Name') + '</label><input type="text" id="new-project-name" class="find-input" autocomplete="off" style="width:100%;" placeholder="' + tr('dialog.projectNamePlaceholder', 'my-game') + '"></div><div><label style="display:block;margin-bottom:4px;color:var(--text-secondary);font-size:12px;">' + tr('dialog.location', 'Location') + '</label><div style="display:flex;gap:6px;"><input type="text" id="new-project-path" class="find-input" autocomplete="off" style="flex:1;" placeholder="' + tr('dialog.locationPlaceholder', '/path/to/parent-folder') + '"><button class="modal-btn" id="browse-new-location" style="font-size:12px;">' + tr('dialog.browse', 'Browse') + '</button></div></div></div><div class="modal-footer"><button class="modal-btn primary" id="new-project-create">' + tr('dialog.create', 'Create') + '</button></div></div>';
  document.body.appendChild(overlay);

  // Close only via the header × — no Cancel button, no backdrop click
  overlay.querySelector('.modal-close').addEventListener('click', () => overlay.remove());

  overlay.querySelector('#browse-new-location').addEventListener('click', () => {
    showFolderBrowser(overlay.querySelector('#new-project-path'));
  });

  const createBtn = overlay.querySelector('#new-project-create');

  createBtn.addEventListener('click', async () => {
    const name = overlay.querySelector('#new-project-name').value.trim();
    const location = overlay.querySelector('#new-project-path').value.trim();
    if (!name) {
      showErrorOverlay('New Project', 'Project name is required.');
      return;
    }

    if (!await flushProjectToolState()) return;

    // Close the dialog right away; a blocking overlay reports the progress
    overlay.remove();
    showCreatingOverlay(undefined, 6);
    setCreatingStatus('Creating project: ' + name);
    let opening = false;
    let failure = null;

    // Output sits behind the start screen, so every failure is repeated in
    // an overlay on top of it — one visible exit, logged once.
    const failCreate = (message) => {
      if (failure) return;
      failure = message;
      addOutput(message, 'error');
      closeCreatingOverlay();
      showErrorOverlay('Create Failed', message);
    };

    addOutput('Creating project: ' + name + ' at ' + location, 'info');

    postSSE('/api/project/create', { name, path: location }, (data) => {
      if (data.type === 'complete') {
        // Wait until every remaining step had its display time — a fast
        // create must not skip "Initializing..." / "Project ready." on screen.
        opening = true;
        whenStepsDrained(() => {
          addOutput('Project created: ' + data.project.path, 'stdout');

          // Open the freshly created project, then drop the overlay
          fetch('/api/project/open', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: data.project.path })
          })
            .then(r => r.json())
            .then(proj => {
              if (proj.error) {
                failCreate(proj.error);
                return;
              }
              addOutput('Project opened: ' + proj.name + ' (' + proj.path + ')', 'info');
              saveUIState();
              try {
                let recent = JSON.parse(window.TmgJsonState.getItem('tmg-recent-projects') || '[]');
                const existing = recent.findIndex(p => p.path === proj.path);
                const prevUI = existing >= 0 ? recent[existing].ui : undefined;
                if (existing >= 0) recent.splice(existing, 1);
                const entry = { name: proj.name, path: proj.path };
                if (prevUI) entry.ui = prevUI;
                recent.unshift(entry);
                window.TmgJsonState.setItem('tmg-recent-projects', JSON.stringify(recent));
                window.TmgJsonState.setItem('tmg-current-project', proj.path);
              } catch (e) {}
              if (window.editor) window.editor.closeAllTabs();
              enqueueStep('Loading ' + proj.name + '...');
              loadProjectFully(proj, () => {
                // "Project ready." already got its full display time from
                // the server steps — hold this last message, then close.
                whenStepsDrained(() => completeCreatingOverlay());
              });
              updateStatusBarPath();
            })
            .catch(e => {
              failCreate('Failed to open project: ' + e.message);
            });
        });
      } else if (data.type === 'error') {
        flushStepsToOutput();
        failCreate(data.error || data.message || (typeof data.data === 'string' ? data.data : '') || 'Unknown error');
      } else if (data.type === 'info') {
        enqueueStep(data.message);
      }
      // step events: reported through the info/error events above
    }, () => {
      // Stream ended without setup finishing: never leave the overlay stuck
      if (!opening && !failure) failCreate('Project creation did not finish.');
    }, (err) => {
      flushStepsToOutput();
      failCreate('Failed to connect to server' + (err && err.message ? ': ' + err.message : ''));
    });
  });

  overlay.querySelector('#new-project-name').focus();
}

function showFolderBrowser(targetInput) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay solid';
  overlay.innerHTML = '<div class="modal" style="max-width:600px;"><div class="modal-header"><span class="modal-title">' + tr('dialog.selectFolder', 'Select Folder') + '</span><button class="modal-close" aria-label="' + tr('dialog.close', 'Close') + '">&times;</button></div><div class="modal-body"><div id="browse-current" style="font-family:\'JetBrains Mono\',monospace;font-size:12px;color:var(--accent);padding:6px;background:var(--bg-secondary);border:var(--pixel) solid var(--border-dark);margin-bottom:8px;word-break:break-all;"></div><button class="modal-btn" id="browse-up" style="font-size:12px;margin-bottom:8px;">' + tr('dialog.up', 'Up') + '</button><div id="browse-folders" style="max-height:300px;overflow:auto;border:var(--pixel) solid var(--border-dark);background:var(--bg-secondary);"></div></div><div class="modal-footer"><button class="modal-btn modal-close-btn">' + tr('dialog.cancel', 'Cancel') + '</button><button class="modal-btn primary" id="browse-select">' + tr('dialog.selectThisFolder', 'Select This Folder') + '</button></div></div>';
  document.body.appendChild(overlay);

  let currentPath = '';
  let selectedPath = '';

  function loadBrowse(browsePath) {
    fetch('/api/browse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: browsePath || '' })
    })
      .then(r => r.json())
      .then(data => {
        if (data.error) {
          addOutput('Browse error: ' + data.error, 'stderr');
          return;
        }
        currentPath = data.path;
        selectedPath = data.path;
        overlay.querySelector('#browse-current').textContent = currentPath;
        const container = overlay.querySelector('#browse-folders');
        container.innerHTML = '';
        if (!data.folders || data.folders.length === 0) {
          container.innerHTML = '<div style="color:var(--text-muted);font-size:12px;padding:8px;">' + tr('dialog.noSubfolders', 'No subfolders.') + '</div>';
        } else {
          data.folders.forEach(folder => {
            const item = document.createElement('div');
            item.style.cssText = 'padding:4px 8px;cursor:pointer;font-size:13px;color:var(--text-primary);display:flex;align-items:center;gap:6px;';
            item.innerHTML = window.Icons.folder + '<span>' + folder.name + '</span>';
            item.addEventListener('mouseenter', () => {
              if (selectedPath !== folder.path) item.style.background = 'var(--bg-hover)';
            });
            item.addEventListener('mouseleave', () => {
              if (selectedPath !== folder.path) item.style.background = '';
            });
            item.addEventListener('click', () => {
              selectedPath = folder.path;
              container.querySelectorAll('div').forEach(d => d.style.background = '');
              item.style.background = 'var(--accent-dim)';
            });
            item.addEventListener('dblclick', () => {
              loadBrowse(folder.path);
            });
            container.appendChild(item);
          });
        }
      })
      .catch(e => addOutput('Browse error: ' + e.message, 'stderr'));
  }

  loadBrowse('');

  overlay.querySelector('.modal-close').addEventListener('click', () => overlay.remove());
  overlay.querySelector('.modal-close-btn').addEventListener('click', () => overlay.remove());
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

  overlay.querySelector('#browse-up').addEventListener('click', () => {
    fetch('/api/browse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: currentPath })
    })
      .then(r => r.json())
      .then(data => {
        if (data.parent) loadBrowse(data.parent);
      });
  });

  overlay.querySelector('#browse-select').addEventListener('click', () => {
    if (targetInput) targetInput.value = selectedPath;
    overlay.remove();
  });
}

function openProjectDialog() {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay clear';
  overlay.innerHTML = '<div class="modal"><div class="modal-header"><span class="modal-title">' + tr('dialog.openProject', 'Open Project') + '</span><button class="modal-close" aria-label="' + tr('dialog.close', 'Close') + '">&times;</button></div><div class="modal-body"><div><label style="display:block;margin-bottom:4px;color:var(--text-secondary);font-size:12px;">' + tr('dialog.projectPath', 'Project Path') + '</label><div style="display:flex;gap:6px;"><input type="text" id="open-project-path" class="find-input" autocomplete="off" style="flex:1;" placeholder="' + tr('dialog.projectPathPlaceholder', '/path/to/your-project') + '"><button class="modal-btn" id="browse-project" style="font-size:12px;">' + tr('dialog.browse', 'Browse') + '</button></div></div><div style="margin-top:12px;"><label style="display:block;margin-bottom:4px;color:var(--text-secondary);font-size:12px;">' + tr('dialog.recentProjects', 'Recent Projects') + '</label><div id="recent-projects-list" style="max-height:150px;overflow:auto;border:var(--pixel) solid var(--border-dark);background:var(--bg-secondary);padding:4px;"></div></div></div><div class="modal-footer"><button class="modal-btn primary" id="open-project-btn">' + tr('dialog.open', 'Open') + '</button></div></div>';
  document.body.appendChild(overlay);

  // Close only via the header × — no Cancel button, no backdrop click
  overlay.querySelector('.modal-close').addEventListener('click', () => overlay.remove());

  const pathInput = overlay.querySelector('#open-project-path');
  const openBtn = overlay.querySelector('#open-project-btn');
  const browseBtn = overlay.querySelector('#browse-project');
  const recentList = overlay.querySelector('#recent-projects-list');

  let recent = [];
  try {
    recent = JSON.parse(window.TmgJsonState.getItem('tmg-recent-projects') || '[]');
  } catch (e) {}

  function renderRecentRows() {
    recentList.innerHTML = '';
    if (recent.length === 0) {
      recentList.innerHTML = '<div style="color:var(--text-muted);font-size:12px;padding:4px;">' + tr('dialog.noRecent', 'No recent projects.') + '</div>';
      return;
    }
    recent.forEach(p => {
      const item = document.createElement('div');
      item.style.cssText = 'display:flex;align-items:center;gap:6px;padding:4px 8px;cursor:pointer;font-size:12px;color:var(--text-secondary);width:max-content;min-width:100%;';
      const label = document.createElement('span');
      label.style.cssText = 'flex:1 1 auto;white-space:nowrap;';
      label.textContent = p.name + ' — ' + p.path;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'recent-remove';
      del.innerHTML = '&times;';
      del.title = tr('dialog.removeRecent', 'Remove from Recent Projects');
      del.setAttribute('aria-label', 'Remove from Recent Projects');
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        removeFromRecent(p.path);
        recent = recent.filter(x => x.path !== p.path);
        renderRecentRows();
      });
      item.appendChild(label);
      item.appendChild(del);
      item.addEventListener('mouseenter', () => { item.style.background = 'var(--bg-hover)'; });
      item.addEventListener('mouseleave', () => { item.style.background = ''; });
      item.addEventListener('click', () => { pathInput.value = p.path; });
      recentList.appendChild(item);
    });
  }

  // Render right away — waiting for the path check made the list pop in
  // (and re-pop when nothing had changed).
  renderRecentRows();

  if (recent.length > 0) {
    const paths = recent.map(p => p.path);
    fetch('/api/path-exists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths })
    })
      .then(r => r.json())
      .then(results => {
        const missingPaths = results.filter(r => !r.exists).map(r => r.path);
        if (missingPaths.length === 0) return;
        const validPaths = new Set(results.filter(r => r.exists).map(r => r.path));
        const cleaned = recent.filter(p => validPaths.has(p.path));
        window.TmgJsonState.setItem('tmg-recent-projects', JSON.stringify(cleaned));
        recent = cleaned;
        // Also drop saved UI state for folders that no longer exist
        missingPaths.forEach(p => {
          window.TmgJsonState.removeItem('tmg-ui-state:' + p);
          if (window.TmgJsonState.getItem('tmg-current-project') === p) {
            window.TmgJsonState.removeItem('tmg-current-project');
          }
        });
        renderRecentRows();
      })
      .catch(() => {});
  }

  browseBtn.addEventListener('click', () => {
    showFolderBrowser(pathInput);
  });

  openBtn.addEventListener('click', async () => {
    const projectPath = pathInput.value.trim();
    if (!projectPath) return;
    if (!await flushProjectToolState()) return;

    // Persist the outgoing project's UI while its path is still current.
    saveUIState();

    // Close the dialog at once; the blocking loading card reports progress
    // and only closes once the project is fully loaded.
    overlay.remove();
    showCreatingOverlay('Opening Project', 3);
    enqueueStep('Opening project...');

    fetch('/api/project/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: projectPath })
    })
      .then(r => r.json())
      .then(data => {
        if (data.error) {
          closeCreatingOverlay();
          addOutput('Error: ' + data.error, 'error');
          showProjectNotFound(projectPath);
        } else {
          addOutput('Project opened: ' + data.name + ' (' + data.path + ')', 'info');
          try {
            let recent = JSON.parse(window.TmgJsonState.getItem('tmg-recent-projects') || '[]');
            const existing = recent.findIndex(p => p.path === data.path);
            const prevUI = existing >= 0 ? recent[existing].ui : undefined;
            if (existing >= 0) recent.splice(existing, 1);
            const entry = { name: data.name, path: data.path };
            if (prevUI) entry.ui = prevUI;
            recent.unshift(entry);
            window.TmgJsonState.setItem('tmg-recent-projects', JSON.stringify(recent));
            window.TmgJsonState.setItem('tmg-current-project', data.path);
          } catch (e) {}
          if (window.editor) window.editor.closeAllTabs();
          enqueueStep('Loading ' + data.name + '...');
          loadProjectFully(data, () => {
            // The last message holds its full display time, then the
            // overlay closes — same cadence as the create flow.
            enqueueStep('Project ready.');
            whenStepsDrained(() => completeCreatingOverlay());
          });
          updateStatusBarPath();
        }
      })
      .catch(e => {
        closeCreatingOverlay();
        addOutput('Failed to open project: ' + e.message, 'error');
        showProjectNotFound(projectPath);
      });
  });

  pathInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      openBtn.click();
    }
  });
}

function showCreatingOverlay(title, plan) {
  closeCreatingOverlay();
  const overlay = document.createElement('div');
  overlay.id = 'creating-overlay';
  // No click handlers on purpose: the overlay must block the whole UI.
  // TMG-styled card; spinner animation kept from the game's loading screen.
  overlay.innerHTML =
    '<div class="creating-card">' +
      '<div class="creating-titlebar"><span class="creating-title">' + (title || 'Creating Project') + '</span></div>' +
      '<div class="creating-card-body">' +
        '<div class="creating-spinner"></div>' +
        '<div id="creating-status" class="creating-status">Getting ready...</div>' +
        '<div class="creating-bar-track"><div class="creating-bar-fill"></div></div>' +
      '</div>' +
    '</div>';
  document.body.appendChild(overlay);
  barPlan = Math.max(1, plan || 3);
  startLoadingBar();
  // The opening status gets its full display slot too — the first real
  // step must never replace it in a flash.
  stepDeadline = Date.now() + STEP_SHOW_MS;
}

// ---- Loading bar -------------------------------------------------------
// Each flow declares how many steps it will show (showCreatingOverlay's
// plan), so every displayed step owns exactly one equal slice of the
// bar: the fill moves at one constant speed, each step advances the
// line by the same distance, and the closing sweep keeps that pace.
const BAR_TICK_MS = 100;
const BAR_TICKS_PER_STEP = 12; // STEP_SHOW_MS / BAR_TICK_MS
let barTimer = null;
let barWidth = 0;
let barCeiling = 0;
let barStepRate = 1;
let barStepsShown = 0;
let barPlan = 3;
let barDone = false;
let barFinishRate = 0;

function setBarWidth(pct) {
  barWidth = pct;
  const fill = document.querySelector('#creating-overlay .creating-bar-fill');
  if (fill) fill.style.width = pct.toFixed(1) + '%';
}

function startLoadingBar() {
  stopLoadingBar();
  barWidth = 0;
  barCeiling = 0;
  barStepsShown = 0;
  barDone = false;
  barFinishRate = 0;
  barStepRate = (100 / Math.max(1, barPlan)) / BAR_TICKS_PER_STEP;
  setBarWidth(0);
  barTimer = setInterval(() => {
    const target = barDone ? 100 : barCeiling;
    if (barWidth < target) {
      // Constant speed: a step's slice lands over its full display slot.
      const step = barDone ? barFinishRate : barStepRate;
      setBarWidth(Math.min(target, barWidth + step));
    }
    if (barDone && barWidth >= 99.9) {
      setBarWidth(100);
      stopLoadingBar();
    }
  }, BAR_TICK_MS);
}

function stopLoadingBar() {
  if (barTimer) { clearInterval(barTimer); barTimer = null; }
}

function bumpLoadingBar() {
  if (barDone) return;
  // Each shown step advances the ceiling by exactly one equal slice.
  barStepsShown += 1;
  barCeiling = Math.min(100, barStepsShown * (100 / Math.max(1, barPlan)));
}

function finishLoadingBar() {
  if (barDone) return;
  barDone = true;
  // The closing leg spans the last step's slot at a constant rate, so
  // the final message sweeps the remainder as evenly as every step.
  barFinishRate = Math.max(0.4, (100 - barWidth) / BAR_TICKS_PER_STEP);
}

// Sweep to 100% only once every planned step had its display slot. The
// create flow queues its last step ("Loading ...") from the client after
// the server's 'complete', so finishing on "Project ready." put the bar
// at 100% before that step was ever counted — the final message then
// appeared under a bar that had already ended.
function maybeFinishLoadingBar() {
  if (barStepsShown >= barPlan) finishLoadingBar();
}

// Each step stays on screen for at least STEP_SHOW_MS before the next one
// takes over, so steps that arrive in a burst never flash by unreadable.
const STEP_SHOW_MS = 1200;
let stepQueue = [];
let stepTimer = null;
let stepDeadline = 0;
let stepDoneCallbacks = [];

function enqueueStep(msg) {
  stepQueue.push(msg);
  scheduleStep();
}

function scheduleStep() {
  if (stepTimer || stepQueue.length === 0) return;
  const wait = Math.max(0, stepDeadline - Date.now());
  stepTimer = setTimeout(() => {
    stepTimer = null;
    const msg = stepQueue.shift();
    setCreatingStatus(msg);
    addOutput(msg, 'info');
    if (stepQueue.length > 0) {
      scheduleStep();
    } else if (stepDoneCallbacks.length > 0) {
      // Completion is waiting on this last step: hold it on screen for
      // its full display time, then settle — never a quick flash.
      stepTimer = setTimeout(() => {
        stepTimer = null;
        runStepDoneCallbacks();
        scheduleStep();
      }, Math.max(0, stepDeadline - Date.now()));
    }
  }, wait);
}

// Move not-yet-shown steps into Output (log stays chronological) without
// flashing them on the overlay, which is closing.
function flushStepsToOutput() {
  if (stepTimer) { clearTimeout(stepTimer); stepTimer = null; }
  const pending = stepQueue;
  stepQueue = [];
  pending.forEach(msg => addOutput(msg, 'info'));
  runStepDoneCallbacks();
}

function runStepDoneCallbacks() {
  if (stepDoneCallbacks.length === 0) return;
  const cbs = stepDoneCallbacks;
  stepDoneCallbacks = [];
  cbs.forEach(cb => { try { cb(); } catch (e) {} });
}

// Run fn only after every queued step got its display time — including
// the tail of the step still on screen when nothing else is pending.
function whenStepsDrained(fn) {
  stepDoneCallbacks.push(fn);
  if (!stepTimer && stepQueue.length === 0) {
    maybeFinishLoadingBar();
    stepTimer = setTimeout(() => {
      stepTimer = null;
      runStepDoneCallbacks();
      scheduleStep();
    }, Math.max(0, stepDeadline - Date.now()));
  }
}

function setCreatingStatus(text) {
  const el = document.getElementById('creating-status');
  if (el) el.textContent = text || '';
  // Every shown step holds its display slot for at least STEP_SHOW_MS
  stepDeadline = Date.now() + STEP_SHOW_MS;
  bumpLoadingBar();
  // Only fill to 100% when every planned step has been shown AND a
  // completion callback is waiting on it. Finishing on any earlier text
  // was wrong: the create stream sends "Project ready" before the final
  // "Loading ..." step, and open-project flights still had steps left.
  if (stepQueue.length === 0 && stepDoneCallbacks.length > 0) maybeFinishLoadingBar();
}

// Successful loads finish the bar, then keep its painted full state visible.
function completeCreatingOverlay() {
  const overlay = document.getElementById('creating-overlay');
  if (!overlay || overlay._completing) return;
  overlay._completing = true;
  finishLoadingBar();
  function waitForFullBar() {
    if (!overlay.isConnected) return;
    if (barWidth < 100) {
      overlay._completionFrame = requestAnimationFrame(waitForFullBar);
      return;
    }
    // Start the hold after a rendering frame so 100% is visible on screen.
    overlay._completionFrame = requestAnimationFrame(() => {
      if (!overlay.isConnected) return;
      overlay._completionTimer = setTimeout(() => {
        if (document.getElementById('creating-overlay') === overlay) closeCreatingOverlay();
      }, 500);
    });
  }
  waitForFullBar();
}

function closeCreatingOverlay() {
  stopLoadingBar();
  flushStepsToOutput();
  stepDeadline = 0;
  const el = document.getElementById('creating-overlay');
  if (el) {
    cancelAnimationFrame(el._completionFrame);
    clearTimeout(el._completionTimer);
    el.remove();
  }
}

function saveFile() {
  if (window.editor && window.editor.currentFile) {
    window.editor.saveFile();
  }
}

function checkCurrentFileErrors() {
  return new Promise((resolve) => {
    if (!window.currentProjectPath) {
      resolve([]);
      return;
    }
    fetch('/api/tsl/check-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: window.currentProjectPath })
    })
      .then(r => r.json())
      .then(data => resolve((data.diagnostics || []).filter(d => d.type === 'error')))
      .catch(() => resolve([]));
  });
}

function runGame() {
  if (!window.currentProjectPath) {
    addOutput('No project open. Please open a project first.', 'stderr');
    return;
  }

  checkCurrentFileErrors().then(errors => {
    if (errors.length > 0) {
      addOutput('Cannot run: ' + errors.length + ' error(s). Fix errors first.', 'stderr');
      for (const e of errors) {
        addOutput(e.filename + ':' + e.line + ' — ' + e.message, 'stderr');
      }
      return;
    }
    doRunGame();
  });
}

function doRunGame() {
  if (!window.currentProjectPath) {
    addOutput('No project open. Please open a project first.', 'stderr');
    return;
  }
  addOutput('RUN', 'info');
  addOutput('Building and serving game...', 'info');

  postSSE('/api/game/start', { project: window.currentProjectPath }, (data) => {
    if (data.type === 'stdout') {
      addOutput(data.data, 'stdout');
    } else if (data.type === 'stderr') {
      addOutput(data.data, 'stderr');
    } else if (data.type === 'info') {
      addOutput(data.data, 'info');
    } else if (data.type === 'error') {
      addOutput(data.data, 'stderr');
      addOutput('RUN FAILED', 'error');
    } else if (data.type === 'end') {
      const result = JSON.parse(data.data);
      if (result.success && result.url) {
        addOutput('Game running at ' + result.url, 'stdout');
        if (window.preview && window.preview.loadPreview) {
          window.preview.loadPreview(result.url);
        }
      } else {
        addOutput('Run failed with exit code ' + (result.code || 'unknown'), 'stderr');
      }
    }
  }, () => {}, (err) => {
    addOutput('Run connection error: ' + (err.message || err), 'stderr');
  });
}

function stopGame() {
  if (!window.currentProjectPath) {
    addOutput('No project open. Nothing to stop.', 'stderr');
    return;
  }
  addOutput('Stopping game...', 'info');
  fetch('/api/game/stop', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: window.currentProjectPath })
  })
    .then(r => r.json())
    .then(data => {
      if (data.error) {
        addOutput('Error: ' + data.error, 'stderr');
      } else {
        addOutput('Game stopped.', 'stdout');
        if (window.preview && window.preview.clearPreview) {
          window.preview.clearPreview();
        }
      }
    })
    .catch(e => addOutput('Failed: ' + e.message, 'stderr'));
}

function restartGame() {
  stopGame();
  setTimeout(() => runGame(), 500);
}

function buildProject() {
  checkCurrentFileErrors().then(errors => {
    if (errors.length > 0) {
      addOutput('Cannot build: ' + errors.length + ' error(s). Fix errors first.', 'stderr');
      for (const e of errors) {
        addOutput(e.filename + ':' + e.line + ' — ' + e.message, 'stderr');
      }
      return;
    }
    doBuildProject();
  });
}

function doBuildProject() {
  addOutput('BUILD', 'info');
  addOutput('Running TME build...', 'info');

  postSSE('/api/build', { project: window.currentProjectPath || '' }, (data) => {
    if (data.type === 'stdout') {
      addOutput(data.data, 'stdout');
    } else if (data.type === 'stderr') {
      addOutput(data.data, 'stderr');
    } else if (data.type === 'info') {
      addOutput(data.data, 'info');
    } else if (data.type === 'error') {
      addOutput(data.data, 'stderr');
      addOutput('BUILD FAILED', 'error');
    } else if (data.type === 'end') {
      const result = JSON.parse(data.data);
      if (result.success) {
        addOutput('Build successful.', 'stdout');
      } else {
        addOutput('Build failed with exit code ' + (result.code || 'unknown'), 'stderr');
      }
    }
  }, () => {}, (err) => {
    addOutput('Build connection error.', 'stderr');
  });
}

function exportGame(platform) {
  if (!window.currentProjectPath) {
    addOutput('No project open. Please open a project first.', 'stderr');
    return;
  }
  checkCurrentFileErrors().then(errors => {
    if (errors.length > 0) {
      addOutput('Cannot export: ' + errors.length + ' error(s). Fix errors first.', 'stderr');
      for (const e of errors) {
        addOutput(e.filename + ':' + e.line + ' — ' + e.message, 'stderr');
      }
      return;
    }
    doExportGame(platform);
  });
}

function doExportGame(platform) {
  const label = platform === 'windows' ? 'EXPORT WINDOWS' : platform === 'web' ? 'EXPORT HTML' : 'EXPORT LINUX';
  addOutput(label, 'info');
  addOutput('Building and packaging ' + platform + ' export...', 'info');
  postSSE('/api/export', { project: window.currentProjectPath, platform }, (data) => {
    if (data.type === 'stdout') {
      addOutput(data.data, 'stdout');
    } else if (data.type === 'stderr') {
      addOutput(data.data, 'stderr');
    } else if (data.type === 'info') {
      addOutput(data.data, 'info');
    } else if (data.type === 'error') {
      addOutput(data.data, 'stderr');
      addOutput(label + ' FAILED', 'error');
    } else if (data.type === 'end') {
      const result = JSON.parse(data.data);
      if (result.success) {
        addOutput('Export successful: ' + result.directory, 'stdout');
        if (result.archive) addOutput('Archive: ' + result.archive, 'stdout');
        showExportDoneDialog(result);
      } else {
        addOutput('Export failed.', 'stderr');
      }
    }
  }, () => {}, (err) => {
    addOutput('Export connection error.', 'stderr');
  });
}

function exportNativeGame(platform) {
  if (!window.currentProjectPath) {
    addOutput('No project open. Please open a project first.', 'stderr');
    return;
  }
  checkCurrentFileErrors().then(errors => {
    if (errors.length > 0) {
      addOutput('Cannot export: ' + errors.length + ' error(s). Fix errors first.', 'stderr');
      for (const e of errors) {
        addOutput(e.filename + ':' + e.line + ' — ' + e.message, 'stderr');
      }
      return;
    }
    doExportNativeGame(platform);
  });
}

function doExportNativeGame(platform) {
  const label = platform === 'windows' ? 'EXPORT WINDOWS (NATIVE)' : platform === 'android' ? 'EXPORT ANDROID (NATIVE)' : 'EXPORT LINUX WAYLAND (NATIVE)';
  addOutput(label, 'info');
  postSSE('/api/export-native', { project: window.currentProjectPath, platform }, (data) => {
    if (data.type === 'stdout') addOutput(data.data, 'stdout');
    else if (data.type === 'stderr') addOutput(data.data, 'stderr');
    else if (data.type === 'info') addOutput(data.data, 'info');
    else if (data.type === 'error') { addOutput(data.data, 'stderr'); addOutput(label + ' FAILED', 'error'); }
    else if (data.type === 'end') {
      const result = JSON.parse(data.data);
      if (result.success) {
        addOutput('Export successful: ' + result.directory, 'stdout');
        if (result.executable) addOutput('File: ' + result.executable, 'stdout');
        showExportDoneDialog(result);
      } else addOutput('Export failed.', 'stderr');
    }
  }, () => {}, (err) => {
    addOutput('Export connection error.', 'stderr');
  });
}

async function flushProjectToolState() {
  const jobs = [];
  document.querySelectorAll('#docs-view iframe').forEach(frame => {
    try {
      if (typeof frame.contentWindow?.tmgFlushProjectState === 'function') jobs.push(frame.contentWindow.tmgFlushProjectState());
    } catch (error) { jobs.push(Promise.reject(error)); }
  });
  try { await Promise.all(jobs); return true; }
  catch (error) { showErrorOverlay('Save Failed', 'Could not save tool drafts: ' + error.message); return false; }
}

async function closeProject() {
  if (!await flushProjectToolState()) return;
  saveUIState();
  addOutput('Project closed.', 'info');
  window.currentProjectPath = null;
  updateStatusBarPath();
  window.updateStatusBarFile(null);
  ['tool-pos', 'tool-size', 'tool-zoom', 'tool-rot'].forEach(function (id) {
    const el = document.getElementById(id);
    if (el) el.textContent = '';
  });
  window.TmgJsonState.removeItem('tmg-current-project');
  await window.TmgJsonState.flush();
  fetch('/api/project/close', { method: 'POST' }).catch(() => {});
  window.tmeApiCompletionItems = [];
  if (window.clearProjectSymbols) window.clearProjectSymbols();
  if (window.editor && window.editor.closeAllTabs) window.editor.closeAllTabs();
  if (window.preview && window.preview.clearPreview) window.preview.clearPreview();
  if (window.explorer && window.explorer.closeProject) window.explorer.closeProject();
}

function showProcessStatus() {
  fetch('/api/processes')
    .then(r => r.json())
    .then(data => {
      if (!data.processes || data.processes.length === 0) {
        addOutput('No running processes.', 'info');
        return;
      }

      addOutput('Active Processes:', 'info');
      for (const proc of data.processes) {
        addOutput('  ' + proc.id + ' [' + proc.status + '] PID: ' + (proc.pid || 'N/A'), 'stdout');
      }
    })
    .catch(e => addOutput('Failed to fetch processes: ' + e.message, 'stderr'));
}

function killProcessById(id) {
  fetch('/api/process/' + id + '/kill', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  })
    .then(r => r.json())
    .then(data => {
      if (data.error) {
        addOutput('Failed to kill ' + id + ': ' + data.error, 'stderr');
      } else {
        addOutput('Process ' + id + ' killed.', 'stdout');
      }
    })
    .catch(e => addOutput('Failed to kill ' + id + ': ' + e.message, 'stderr'));
}

function showAboutModal() {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = '<div class="modal"><div class="modal-header"><span class="modal-title">' + tr('dialog.aboutTmg', 'About TMG') + '</span><button class="modal-close" aria-label="' + tr('dialog.close', 'Close') + '">&times;</button></div><div class="modal-body"><h3 style="color:var(--accent);margin-bottom:8px;">TMG</h3><p style="color:var(--text-secondary);font-size:12px;">' + tr('dialog.version', 'Version {version}', { version: '…' }) + '</p><p style="color:var(--text-secondary);font-size:12px;margin-top:8px;">' + tr('dialog.aboutDescription', 'A web-based game editor for TSL + TME.') + '</p></div><div class="modal-footer"><button class="modal-btn modal-close-btn">' + tr('dialog.close', 'Close') + '</button></div></div>';
  document.body.appendChild(overlay);

  const versionEl = overlay.querySelector('.modal-body p');
  fetch('/api/version')
    .then(r => r.json())
    .then(j => { if (versionEl) versionEl.textContent = tr('dialog.version', 'Version {version}', { version: j.version || '0.0.0' }); })
    .catch(() => { if (versionEl) versionEl.textContent = tr('dialog.versionUnknown', 'Version unknown'); });

  overlay.querySelector('.modal-close').addEventListener('click', () => overlay.remove());
  overlay.querySelector('.modal-close-btn').addEventListener('click', () => overlay.remove());
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
}

function initBottomTabs() {
  const tabs = document.querySelectorAll('.bottom-tab');
  const outputClearBtn = document.getElementById('output-clear');
  const consoleClearBtn = document.getElementById('console-clear');

  function updateClearBtnVisibility() {
    const activeTab = document.querySelector('.bottom-tab.active');
    if (!activeTab) return;
    const tabName = activeTab.dataset.tab;
    if (outputClearBtn) outputClearBtn.style.display = tabName === 'output' ? '' : 'none';
    if (consoleClearBtn) consoleClearBtn.style.display = tabName === 'console' ? '' : 'none';
  }

  if (outputClearBtn) {
    outputClearBtn.addEventListener('click', () => {
      const log = document.getElementById('output-log');
      if (log) log.innerHTML = '';
    });
  }

  if (consoleClearBtn) {
    consoleClearBtn.addEventListener('click', () => {
      const log = document.getElementById('console-log');
      if (log) log.innerHTML = '';
    });
  }

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const tabName = tab.dataset.tab;
      document.querySelectorAll('.bottom-tab-content').forEach(c => c.classList.remove('active'));
      document.getElementById(tabName + '-content').classList.add('active');
      updateClearBtnVisibility();
      saveUIState();
    });
  });

  updateClearBtnVisibility();
}

function initHotReloadToggle() {
  const toggle = document.getElementById('hot-reload-toggle');
  if (!toggle) return;

  toggle.addEventListener('click', () => {
    const currentEnabled = window.hotReload && window.hotReload.enabled;
    window.setHotReloadEnabled(!currentEnabled);
    toggle.classList.toggle('active', !currentEnabled);
    toggle.setAttribute('data-tip', 'Hot Reload: ' + (!currentEnabled ? 'On' : 'Off'));
    saveUIState();
  });
}

function initFindWidget() {
  const widget = document.getElementById('find-widget');
  document.getElementById('find-close').addEventListener('click', () => {
    widget.style.display = 'none';
    document.getElementById('find-count').textContent = '';
    document.getElementById('find-position').textContent = '';
    findHighlightOffset = -1;
    const hl = document.getElementById('match-highlight');
    if (hl) hl.style.display = 'none';
    if (window.editor && window.editor.clearLineHighlight) window.editor.clearLineHighlight();
  });
}

const findState = { query: '', matches: [], index: -1 };
let findHighlightOffset = -1;

function positionFindHighlight(editor) {
  if (!editor || findHighlightOffset < 0) return;
  const text = editor.value;
  const lineNum = getLineForOffset(text, findHighlightOffset);
  const highlight = document.getElementById('match-highlight');
  if (!highlight) return;
  const computed = window.getComputedStyle(editor);
  const lineHeight = parseFloat(computed.lineHeight) || 22;
  const paddingTop = parseFloat(computed.paddingTop) || 8;
  const top = paddingTop + (lineNum - 1) * lineHeight - editor.scrollTop;
  highlight.style.top = top + 'px';
  highlight.style.height = lineHeight + 'px';
  highlight.style.display = 'block';
}

function highlightMatchedLine(editor, offset) {
  findHighlightOffset = offset;
  const lineNum = getLineForOffset(editor.value, offset);
  if (window.editor && window.editor.highlightLine) {
    window.editor.highlightLine(lineNum);
  }
  editor.focus();
  editor.setSelectionRange(offset, offset + findState.query.length);
  if (window.editor && window.editor.revealCursor) window.editor.revealCursor();
  // Position after focusing/selecting so the textarea has already scrolled
  // the match into view.
  positionFindHighlight(editor);
}

function updateFindCount() {
  const el = document.getElementById('find-count');
  if (!el) return;
  const total = findState.matches.length;
  if (!findState.query || total === 0) { el.textContent = ''; return; }
  const cur = findState.index >= 0 ? findState.index + 1 : 0;
  el.textContent = tr('find.of', '{current} of {total}', { current: cur, total });
}

function updateFindPosition(text, offset) {
  const posEl = document.getElementById('find-position');
  if (!posEl) return;
  if (offset < 0) { posEl.textContent = ''; return; }
  let line = 1, col = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') { line++; col = 1; } else { col++; }
  }
  posEl.textContent = tr('find.lineCol', 'Ln {line}, Col {col}', { line, col });
}

function computeFindMatches(query) {
  const editor = window.editor && window.editor.getEditor ? window.editor.getEditor() : null;
  if (!editor || !query) {
    findState.matches = [];
    findState.index = -1;
    updateFindCount();
    highlightAllMatchLines([]);
    return [];
  }
  const text = editor.value;
  const matches = [];
  let pos = 0;
  while (true) {
    const idx = text.indexOf(query, pos);
    if (idx === -1) break;
    matches.push(idx);
    pos = idx + query.length;
  }
  findState.matches = matches;
  if (findState.index >= matches.length) findState.index = matches.length > 0 ? 0 : -1;
  updateFindCount();
  highlightAllMatchLines(matches);
  return matches;
}

function getLineForOffset(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') line++;
  }
  return line;
}

function highlightAllMatchLines(matches) {
  if (!window.editor || !window.editor.highlightMatchLines) return;
  if (matches.length === 0) {
    window.editor.highlightMatchLines([]);
    return;
  }
  const editor = window.editor.getEditor();
  const text = editor.value;
  const lineNums = matches.map(m => getLineForOffset(text, m));
  window.editor.highlightMatchLines(lineNums);
}

function jumpToFind(direction) {
  const matches = computeFindMatches(findState.query);
  if (matches.length === 0) {
    addOutput('Find: no matches for "' + findState.query + '"', 'info');
    updateFindCount();
    return;
  }
  if (direction > 0) {
    findState.index = (findState.index + 1) % matches.length;
  } else {
    findState.index = (findState.index - 1 + matches.length) % matches.length;
  }
  updateFindCount();
  const editor = window.editor.getEditor();
  const text = editor.value;
  const start = matches[findState.index];
  editor.focus();
  editor.setSelectionRange(start, start + findState.query.length);
  updateFindPosition(text, start);
  highlightMatchedLine(editor, start);
}

function replaceCurrent() {
  if (!findState.query) return;
  const editor = window.editor && window.editor.getEditor ? window.editor.getEditor() : null;
  if (!editor) return;

  const matches = computeFindMatches(findState.query);
  if (matches.length === 0) {
    addOutput('Replace: no matches for "' + findState.query + '"', 'info');
    return;
  }
  if (findState.index < 0 || findState.index >= matches.length) findState.index = 0;

  const start = matches[findState.index];
  const replaceText = document.getElementById('replace-input').value;
  if (window.editor.saveUndoState) window.editor.saveUndoState();
  editor.setRangeText(replaceText, start, start + findState.query.length);
  const caret = start + replaceText.length;
  editor.focus();
  editor.setSelectionRange(caret, caret);

  // Recompute from the edited text instead of shifting indices by hand.
  const remaining = computeFindMatches(findState.query);
  findState.index = remaining.findIndex(m => m >= caret);

  if (window.editor.notifyExternalEdit) window.editor.notifyExternalEdit();
}

function replaceAllFind() {
  const query = findState.query;
  const replaceText = document.getElementById('replace-input').value;
  if (!query) return;
  const editor = window.editor && window.editor.getEditor ? window.editor.getEditor() : null;
  if (!editor) return;

  const text = editor.value;
  const parts = text.split(query);
  const count = parts.length - 1;
  if (count === 0) {
    addOutput('Replace All: no matches for "' + query + '"', 'info');
    return;
  }

  // Replace across the WHOLE document, not just after the caret.
  const caret = Math.min(editor.selectionStart, text.length);
  const occurrencesBeforeCaret = text.substring(0, caret).split(query).length - 1;
  if (window.editor.saveUndoState) window.editor.saveUndoState();
  editor.value = parts.join(replaceText);

  const delta = occurrencesBeforeCaret * (replaceText.length - query.length);
  const newCaret = Math.max(0, Math.min(caret + delta, editor.value.length));
  editor.setSelectionRange(newCaret, newCaret);

  findState.matches = [];
  findState.index = -1;
  addOutput('Replace All: replaced ' + count + ' occurrence(s) of "' + query + '"', 'info');
  editor.focus();
  if (window.editor.notifyExternalEdit) window.editor.notifyExternalEdit();
}

function initFindReplace() {
  const codeEditor = document.getElementById('code-editor');
  if (codeEditor) {
    codeEditor.addEventListener('scroll', () => positionFindHighlight(codeEditor));
  }
  const findInput = document.getElementById('find-input');
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      findState.query = findInput.value;
      jumpToFind(e.shiftKey ? -1 : 1);
    }
  });
  findInput.addEventListener('input', () => {
    findState.query = findInput.value;
    findState.index = findState.query ? -1 : -1;
    computeFindMatches(findState.query);
    const hl = document.getElementById('match-highlight');
    if (hl) hl.style.display = 'none';
    if (window.editor && window.editor.clearCurrentHighlight) window.editor.clearCurrentHighlight();
  });

  document.getElementById('find-next').addEventListener('click', () => {
    findState.query = findInput.value;
    jumpToFind(1);
  });
  document.getElementById('find-prev').addEventListener('click', () => {
    findState.query = findInput.value;
    jumpToFind(-1);
  });
  document.getElementById('replace-btn').addEventListener('click', () => {
    findState.query = findInput.value;
    computeFindMatches(findState.query);
    replaceCurrent();
  });
  document.getElementById('replace-all-btn').addEventListener('click', () => {
    findState.query = findInput.value;
    replaceAllFind();
  });

  // F3 / Shift+F3 repeat last search.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F3' && findState.query) {
      e.preventDefault();
      jumpToFind(e.shiftKey ? -1 : 1);
    }
  });

  // Reposition highlight on scroll
  const editor = window.editor && window.editor.getEditor ? window.editor.getEditor() : null;
  if (editor) {
    editor.addEventListener('scroll', () => {
      if (findState.index < 0 || !findState.query) return;
      const match = findState.matches[findState.index];
      if (match !== undefined) highlightMatchedLine(editor, match);
    });
  }
}

function showFindWidget(showReplace) {
  const widget = document.getElementById('find-widget');
  widget.style.display = 'flex';
  if (showReplace) {
    document.getElementById('replace-input').style.display = 'inline-block';
    document.getElementById('replace-btn').style.display = 'inline-block';
    document.getElementById('replace-all-btn').style.display = 'inline-block';
  } else {
    document.getElementById('replace-input').style.display = 'none';
    document.getElementById('replace-btn').style.display = 'none';
    document.getElementById('replace-all-btn').style.display = 'none';
  }
  document.getElementById('find-input').focus();
  document.getElementById('find-input').select();
}

function initContextMenu() {
  document.addEventListener('contextmenu', (e) => {
    const explorerItem = e.target.closest('.explorer-item');
    if (explorerItem) {
      e.preventDefault();
      showContextMenu(e.clientX, e.clientY, [
        { label: 'Open', action: () => {} },
        { label: 'Rename', action: () => {} },
        { divider: true },
        { label: 'Delete', action: () => {} }
      ]);
    }
  });

  document.addEventListener('click', () => {
    const existing = document.querySelector('.context-menu');
    if (existing) existing.remove();
  });
}

function showContextMenu(x, y, items) {
  const existing = document.querySelector('.context-menu');
  if (existing) existing.remove();

  const menu = document.createElement('div');
  menu.className = 'context-menu';
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';

  items.forEach(item => {
    if (item.divider) {
      const divider = document.createElement('div');
      divider.className = 'context-menu-divider';
      menu.appendChild(divider);
    } else {
      const menuItem = document.createElement('div');
      menuItem.className = 'context-menu-item';
      menuItem.textContent = item.label;
      menuItem.addEventListener('click', () => {
        item.action();
        menu.remove();
      });
      menu.appendChild(menuItem);
    }
  });

  document.body.appendChild(menu);
}

function initKeyboardShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key === 's') {
      e.preventDefault();
      saveFile();
    }
    if (e.ctrlKey && e.key === 'f') {
      e.preventDefault();
      showFindWidget();
    }
    if (e.ctrlKey && e.key === 'h') {
      e.preventDefault();
      showFindWidget(true);
    }
    if (e.ctrlKey && !e.shiftKey && e.key === 'b') {
      e.preventDefault();
      toggleRightPanel();
    }
    if (e.ctrlKey && !e.shiftKey && e.key === 'j') {
      e.preventDefault();
      toggleBottomPanel();
    }
    if (e.key === 'F5') {
      e.preventDefault();
      runGame();
    }
    if (e.ctrlKey && e.shiftKey && e.key === 'B') {
      e.preventDefault();
      buildProject();
    }
  });

  // Browser-only combos (print, view source, find bar, downloads...) are
  // swallowed so every shortcut stays inside the web page.
  document.addEventListener('keydown', (e) => {
    if (e.altKey) return;
    if (e.key === 'F1' || e.key === 'F3') { e.preventDefault(); return; }
    if (!e.ctrlKey && !e.metaKey) return;
    if (e.shiftKey) return;
    const k = (e.key || '').toLowerCase();
    if (k.length === 1 && 'sonpfughjb'.indexOf(k) !== -1) e.preventDefault();
  }, true);

  // Tool iframes (Pixel, Map) forward the studio's own shortcuts here -
  // a keydown inside a frame cannot bubble into this document.
  window.addEventListener('message', (ev) => {
    if (ev.origin !== window.location.origin) return;
    const d = ev.data;
    if (!d || d.type !== 'tmg-shortcut' || !d.combo || !d.combo.key) return;
    document.dispatchEvent(new KeyboardEvent('keydown', {
      key: d.combo.key,
      ctrlKey: !!d.combo.ctrlKey,
      shiftKey: !!d.combo.shiftKey,
      metaKey: !!d.combo.metaKey,
      bubbles: true
    }));
  });
}

function addOutput(text, type) {
  const log = document.getElementById('output-log');
  const line = document.createElement('div');
  line.className = 'output-line ' + (type || 'stdout');
  
  const now = new Date();
  const time = now.toLocaleTimeString('en-GB', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  
  const prefix = (type || 'stdout').toUpperCase();
  
  const timeEl = document.createElement('span');
  timeEl.className = 'output-time';
  timeEl.textContent = time;
  
  const prefixEl = document.createElement('span');
  prefixEl.className = 'output-prefix';
  prefixEl.textContent = prefix;
  
  const textEl = document.createElement('span');
  textEl.className = 'output-text';
  textEl.textContent = text;
  
  line.appendChild(timeEl);
  line.appendChild(prefixEl);
  line.appendChild(textEl);
  log.appendChild(line);
  log.scrollTop = log.scrollHeight;

  document.getElementById('output-content').classList.add('active');
  document.querySelectorAll('.bottom-tab-content').forEach(c => {
    if (c.id !== 'output-content') c.classList.remove('active');
  });
  document.querySelectorAll('.bottom-tab').forEach(t => t.classList.remove('active'));
  const outputTab = document.querySelector('.bottom-tab[data-tab="output"]');
  if (outputTab) outputTab.classList.add('active');
}

window.handleMenuAction = handleMenuAction;
window.addOutput = addOutput;

function initRightPanelTabs() {
  const tabsContainer = document.getElementById('right-panel-tabs') || document.querySelector('.right-panel-tabs');
  const contents = document.querySelectorAll('.right-tab-content');
  const newFileBtn = document.getElementById('explorer-new-file');
  const newFolderBtn = document.getElementById('explorer-new-folder');
  // New file/folder show only on the Explorer tab. Hot Reload / preview
  // Pop out now live in the editor header while the Preview tab is active.
  function updateButtonVisibility() {
    const activeTab = document.querySelector('.right-tab.active');
    const isDocs = !!(activeTab && activeTab.classList.contains('docs-right-tab'));
    const tab = activeTab ? activeTab.dataset.rightTab : 'explorer';
    const isExplorer = !isDocs && tab === 'explorer';
    if (newFileBtn) newFileBtn.style.display = isExplorer ? '' : 'none';
    if (newFolderBtn) newFolderBtn.style.display = isExplorer ? '' : 'none';
  }

  // Restoring a saved tab bypasses the click handlers, so the UI state
  // restore calls this to keep the header buttons in sync.
  window.updateRightHeaderButtons = updateButtonVisibility;

  function activateTab(tab, opts) {
    if (!tab) return;
    document.querySelectorAll('.right-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const isDocs = tab.classList.contains('docs-right-tab');
    const kind = isDocs ? 'docs' : tab.dataset.rightTab;
    contents.forEach(c => c.classList.remove('active'));
    const target = document.getElementById(kind + '-tab-content');
    if (target) target.classList.add('active');
    if (!isDocs && typeof window.setActiveRightDoc === 'function') window.setActiveRightDoc(null);
    updateButtonVisibility();
    if (!opts || !opts.noSave) saveUIState();
  }

  window.activateRightPanelTab = activateTab;
  window.activateStaticRightTab = function(kind, opts) {
    const tab = document.querySelector('.right-tab[data-right-tab="' + kind + '"]');
    if (tab) activateTab(tab, opts);
  };

  if (tabsContainer) {
    tabsContainer.addEventListener('click', (e) => {
      const tab = e.target.closest('.right-tab');
      if (!tab) return;
      if (e.target.closest('.right-tab-close')) {
        if (tab.classList.contains('docs-right-tab')) {
          e.stopPropagation();
          if (typeof window.closeDocsTab === 'function') window.closeDocsTab(tab.dataset.docsType);
        }
        return;
      }
      if (tab.classList.contains('docs-right-tab')) {
        if (typeof window.showDocs === 'function') window.showDocs(tab.dataset.docsType);
        return;
      }
      activateTab(tab);
    });
  }

  updateButtonVisibility();
}

function initConsoleCapture() {
  const consoleLog = document.getElementById('console-log');
  const clearBtn = document.getElementById('console-clear');
  if (!consoleLog) return;

  function addConsoleLine(type, args) {
    const line = document.createElement('div');
    line.className = 'console-line ' + type;
    const text = Array.from(args).map(a => {
      if (typeof a === 'object') {
        try { return JSON.stringify(a, null, 2); } catch(e) { return String(a); }
      }
      return String(a);
    }).join(' ');
    
    const now = new Date();
    const time = now.toLocaleTimeString('en-GB', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    
    const prefix = type.toUpperCase();
    
    const timeEl = document.createElement('span');
    timeEl.className = 'console-time';
    timeEl.textContent = time;
    
    const prefixEl = document.createElement('span');
    prefixEl.className = 'console-prefix';
    prefixEl.textContent = prefix;
    
    const textEl = document.createElement('span');
    textEl.className = 'console-text';
    textEl.textContent = text;
    
    line.appendChild(timeEl);
    line.appendChild(prefixEl);
    line.appendChild(textEl);
    consoleLog.appendChild(line);
    consoleLog.scrollTop = consoleLog.scrollHeight;
  }

  window.addConsoleLine = addConsoleLine;

  const iframe = document.getElementById('preview-frame');
  if (!iframe) return;

  iframe.addEventListener('load', () => {
    try {
      const iframeWin = iframe.contentWindow;
      if (!iframeWin) return;

      ['log', 'info', 'warn', 'error'].forEach(method => {
        const orig = iframeWin.console[method];
        iframeWin.console[method] = function() {
          addConsoleLine(method === 'warn' ? 'warn' : method === 'error' ? 'error' : method, arguments);
          if (orig) orig.apply(iframeWin.console, arguments);
        };
      });

      iframeWin.addEventListener('error', (e) => {
        addConsoleLine('error', [e.message + ' (' + e.filename + ':' + e.lineno + ')']);
      });

      addConsoleLine('system', ['Preview loaded']);
    } catch (e) {
      addConsoleLine('system', ['Preview loaded (cross-origin restricted)']);
    }
  });
}

// Show the code editor caret position (Ln / Col) in the bottom status bar.
window.updateStatusBar = function(text) {
  const el = document.getElementById('tool-pos');
  if (el) el.textContent = text || '';
};

// Show the current project path in the bottom status bar (VSCode-style)
function updateStatusBarPath() {
  updateStartScreen();
  const el = document.getElementById('status-project-path');
  if (!el) return;
  const p = window.currentProjectPath || '';
  el.textContent = p || tr('status.noProject', 'No project');
  el.title = p || tr('status.noProject', 'No project');
  if (typeof window.updateStatusBarFile === 'function') window.updateStatusBarFile();
}

// Show the currently open file's relative path right after the project path
// (so opening a file from the Explorer always makes its path visible).
window.updateStatusBarFile = function updateStatusBarFile(filePath) {
  const el = document.getElementById('status-file-path');
  if (!el) return;
  const current = filePath !== undefined ? filePath : (window.editor && window.editor.currentFile);
  if (current) {
    el.textContent = '› ' + current;
    const project = window.currentProjectPath || '';
    el.title = project ? project + '/' + current : current;
    el.style.display = 'inline-block';
  } else {
    el.textContent = '';
    el.removeAttribute('title');
    el.style.display = 'none';
  }
};

// Custom hover tooltips: [data-tip] elements show an instant themed
// bubble instead of the browser's slow native title tooltip.
function initUiTooltips() {
  const tip = document.createElement('div');
  tip.className = 'ui-tooltip';
  document.body.appendChild(tip);
  let current = null;

  const hide = () => {
    tip.style.display = 'none';
    current = null;
  };

  const place = (el) => {
    const text = el.getAttribute('data-tip');
    if (!text || el.getClientRects().length === 0) { hide(); return; }
    tip.textContent = text;
    tip.style.display = 'block';
    const r = el.getBoundingClientRect();
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let left = Math.round(r.left + r.width / 2 - tw / 2);
    let top = Math.round(r.bottom + 6);
    if (left < 4) left = 4;
    if (left + tw > window.innerWidth - 4) left = window.innerWidth - tw - 4;
    if (top + th > window.innerHeight - 4) top = Math.round(r.top - th - 6);
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  };

  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest ? e.target.closest('[data-tip]') : null;
    if (el) {
      current = el;
      place(el);
    } else if (current) {
      hide();
    }
  });

  // Pointer left the window, or the page scrolled under a open tooltip.
  document.addEventListener('mouseout', (e) => {
    if (!e.relatedTarget && current) hide();
  });
  window.addEventListener('scroll', () => { if (current) hide(); }, true);
  // Clicking hides the bubble (a button may swap to an input right under it)
  document.addEventListener('click', () => { if (current) hide(); }, true);
}

// Bottom bar clock: weekday + day/month/year + time, ticking each second.
function initStatusBarClock() {
  const el = document.getElementById('status-clock');
  if (!el) return;
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const p = (n) => (n < 10 ? '0' : '') + n;
  const tick = () => {
    const d = new Date();
    el.textContent = days[d.getDay()] + ' ' +
      p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' +
      p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  };
  tick();
  setInterval(tick, 1000);
}

// With no project open only the Open/New Project landing screen is shown —
// the rest of the IDE stays hidden behind it until a project loads.
function updateStartScreen() {
  const el = document.getElementById('start-screen');
  if (!el) return;
  el.style.display = window.currentProjectPath ? 'none' : 'flex';
}

// Drop a project from the Recent Projects list only — the folder and the
// open session are left untouched.
function removeFromRecent(p) {
  if (!p) return;
  try {
    const recent = JSON.parse(window.TmgJsonState.getItem('tmg-recent-projects') || '[]');
    const kept = recent.filter(x => x.path !== p);
    if (kept.length === recent.length) return;
    window.TmgJsonState.setItem('tmg-recent-projects', JSON.stringify(kept));
    addOutput('Removed from Recent Projects: ' + p, 'info');
  } catch (e) {}
}

// Per-project UI state lives inside its tmg-recent-projects entry (every
// part: panels, tabs, expansion, docs view, hot reload) — the separate
// tmg-ui-state keys stay gone.
function saveUIState() {
  try {
    const path = window.currentProjectPath;
    if (!path) return;

    const rightPanel = document.querySelector('.right-panel');
    const bottomPanel = document.querySelector('.bottom-panel');
    const state = {};
    if (rightPanel) {
      state.rightWidth = rightPanel.offsetWidth;
      state.rightHidden = rightPanel.classList.contains('hidden');
    }
    if (bottomPanel) {
      state.bottomHeight = bottomPanel.offsetHeight;
      state.bottomHidden = bottomPanel.classList.contains('hidden');
    }
    const rightActive = document.querySelector('.right-tab.active');
    if (rightActive) {
      if (rightActive.classList.contains('docs-right-tab')) {
        state.rightTab = 'docs';
        state.docsView = rightActive.dataset.docsType || null;
      } else {
        state.rightTab = rightActive.dataset.rightTab;
      }
    }
    const docsState = window.tmgDocsState ? window.tmgDocsState() : { activeDocs: null, activeTool: null };
    if (docsState.activeDocs) state.docsView = docsState.activeDocs;
    if (docsState.activeTool) state.activeTool = docsState.activeTool;
    const bottomActive = document.querySelector('.bottom-tab.active');
    if (bottomActive) state.bottomTab = bottomActive.dataset.tab;

    if (window.editor) {
      state.openFiles = window.editor.getOpenFiles() || [];
      state.currentFile = window.editor.currentFile || null;
    }

    if (window.explorer && window.explorer.getExpandedFolders) {
      state.expandedFolders = window.explorer.getExpandedFolders();
    }

    state.currentProjectPath = path;

    // Every docs/tool tab that is open — docs live in the right sidebar,
    // tools (Pixel Editor, Tile Map) stay in the editor area tab strip.
    state.docsTabs = Array.from(document.querySelectorAll('.docs-file-tab'))
      .map(t => t.id.replace(/^docs-tab-/, ''));

    if (window.hotReload) state.hotReload = window.hotReload.enabled;
    if (window.getPreviewTabState) {
      const previewState = window.getPreviewTabState();
      state.previewOpen = previewState.open;
      state.previewActive = previewState.active;
    }

    const recent = JSON.parse(window.TmgJsonState.getItem('tmg-recent-projects') || '[]');
    let entry = recent.find(p => p.path === path);
    if (!entry) {
      entry = { name: path.split('/').pop() || path, path: path };
      recent.unshift(entry);
    }
    entry.ui = state;
    window.TmgJsonState.setItem('tmg-recent-projects', JSON.stringify(recent));
  } catch (e) {}
}

function readUIState(path) {
  try {
    if (!path) return {};
    const recent = JSON.parse(window.TmgJsonState.getItem('tmg-recent-projects') || '[]');
    const entry = recent.find(p => p.path === path);
    return (entry && entry.ui) ? entry.ui : {};
  } catch (e) { return {}; }
}

function removeUIState(path) {
  try {
    window.TmgJsonState.removeItem('tmg-ui-state:' + path);
    if (window.TmgJsonState.getItem('tmg-current-project') === path) {
      window.TmgJsonState.removeItem('tmg-current-project');
    }
  } catch (e) {}
}

// tmg-ui-state is not stored anymore: wipe every leftover key (per-project
// entries and the legacy shared one) so nothing lingers in storage.
function purgeUIStates() {
  try {
    const toRemove = [];
    for (let i = 0; i < window.TmgJsonState.length; i++) {
      const key = window.TmgJsonState.key(i);
      if (key && key.indexOf('tmg-ui-state') === 0) toRemove.push(key);
    }
    toRemove.forEach(key => window.TmgJsonState.removeItem(key));
  } catch (e) {}
}

function restoreUIState() {
  applyUIState(readUIState(''));
}

// Resolves only when everything visible is done: UI state (incl. docs
// view), remembered folder expansion handed to the explorer, and all
// restored tabs finished loading.
function applyProjectUIState(path) {
  if (!path) return Promise.resolve();
  try {
    const state = readUIState(path);
    const uiDone = applyUIState(state);
    if (window.explorer && window.explorer.setExpandedFolders) {
      window.explorer.setExpandedFolders(state.expandedFolders);
    }
    const tabsDone = restoreOpenFiles(path);
    return Promise.all([uiDone, tabsDone]).then(() => {
      if (window._pendingPreviewActive) {
        window._pendingPreviewActive = false;
        if (window.openPreviewTab) window.openPreviewTab(true, { noSave: true });
      }
    });
  } catch (e) {
    return Promise.resolve();
  }
}

// Open a project and call back only when EVERYTHING is loaded: the
// explorer tree, re-expanded folders, restored tabs and UI state. The
// loading overlay stays up until this fires.
function loadProjectFully(project, onDone) {
  let treeDone = false;
  let tabsDone = false;
  let pending = onDone;
  const finish = () => {
    if (treeDone && tabsDone && pending) {
      const cb = pending;
      pending = null;
      cb();
    }
  };
  if (window.explorer && window.explorer.loadProject) {
    window.explorer.loadProject(project, () => { treeDone = true; finish(); });
  } else {
    treeDone = true;
  }
  Promise.resolve(applyProjectUIState(project.path)).then(() => {
    tabsDone = true;
    finish();
  });
  finish();
}

function applyUIState(state) {
  return new Promise((resolve) => {
    try {
      const rp = document.querySelector('.right-panel');
      const rz = document.getElementById('editor-resize');
      // Sizes were saved but never read back: the panel snapped to its
      // default on every reload. They are applied whether the panel is
      // hidden or not, so a re-opened panel comes back at its own size.
      if (state.rightWidth && rp) {
        rp.style.width = Math.max(380, Math.min(window.innerWidth * 0.6, state.rightWidth)) + 'px';
      }
      if (state.rightHidden) {
        if (rp) rp.classList.add('hidden');
        if (rz) rz.classList.add('hidden');
      }

      const bp = document.querySelector('.bottom-panel');
      const bz = document.getElementById('bottom-resize');
      if (state.bottomHeight && bp) {
        bp.style.height = Math.max(180, Math.min(window.innerHeight * 0.7, state.bottomHeight)) + 'px';
      }
      if (state.bottomHidden) {
        if (bp) bp.classList.add('hidden');
        if (bz) bz.classList.add('hidden');
      }
      if (state.rightTab === 'docs') {
        // The active docs tab is restored by restoreDocsTabs/showDocs so the
        // correct doc is selected once its sidebar tab exists.
        document.querySelectorAll('.right-tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.right-tab-content').forEach(c => c.classList.remove('active'));
      } else if (state.rightTab === 'preview') {
        if (window.openPreviewTab) window.openPreviewTab(true, { noSave: true });
      } else if (state.rightTab) {
        const targetTab = document.querySelector('.right-tab[data-right-tab="' + state.rightTab + '"]');
        if (targetTab && window.activateRightPanelTab) {
          window.activateRightPanelTab(targetTab, { noSave: true });
        } else {
          document.querySelectorAll('.right-tab').forEach(t => {
            t.classList.toggle('active', t.dataset.rightTab === state.rightTab);
          });
          document.querySelectorAll('.right-tab-content').forEach(c => {
            c.classList.toggle('active', c.id === state.rightTab + '-tab-content');
          });
          if (window.updateRightHeaderButtons) window.updateRightHeaderButtons();
        }
      }
      if (state.previewOpen === false) {
        if (window.closePreviewTab) window.closePreviewTab({ silent: true, noSave: true });
      } else if (window.ensurePreviewTab) {
        window.openPreviewTab(false, { noSave: true });
      }
      window._pendingPreviewActive = !!state.previewActive;
      if (state.bottomTab) {
        document.querySelectorAll('.bottom-tab').forEach(t => {
          t.classList.toggle('active', t.dataset.tab === state.bottomTab);
        });
        document.querySelectorAll('.bottom-tab-content').forEach(c => {
          c.classList.toggle('active', c.id === state.bottomTab + '-content');
        });
      }

      if (state.hotReload && window.setHotReloadEnabled) {
        window.setHotReloadEnabled(true);
        const hrToggle = document.getElementById('hot-reload-toggle');
        if (hrToggle) {
          hrToggle.classList.add('active');
          hrToggle.setAttribute('data-tip', 'Hot Reload: On');
        }
      }

      // Every docs/tool tab comes back with the project — docs in the right
      // sidebar (active doc separately from active tool) and tool windows
      // (Pixel Editor, Tile Map) in the editor area.
      const docsTabs = Array.isArray(state.docsTabs) ? state.docsTabs : [];
      let activeDoc = state.docsView && !String(state.docsView).startsWith('tool-') ? state.docsView : null;
      if (!activeDoc && state.rightTab === 'docs') {
        activeDoc = docsTabs.find(t => t && !String(t).startsWith('tool-')) || null;
      }
      let activeTool = state.activeTool || (state.docsView && String(state.docsView).startsWith('tool-') ? state.docsView : null);
      if ((docsTabs.length || activeDoc || activeTool || state.rightTab === 'docs') && window.restoreDocsTabs) {
        // The view pops in on a short delay: wait for it too, so the
        // loading overlay never closes before restored state is visible.
        setTimeout(() => {
          Promise.resolve(window.restoreDocsTabs(docsTabs, activeDoc, activeTool)).then(resolve, resolve);
        }, 300);
      } else {
        resolve();
      }
    } catch (e) { resolve(); }
  });
}

// Restores every remembered tab; resolves when the last one is open so
// the loading overlay can wait for it. Bounded by a safety timeout so a
// hung request can never keep the overlay up forever.
function restoreOpenFiles(path) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window._restoringFiles = false;
      resolve();
    };
    const safety = setTimeout(finish, 8000);
    try {
      const project = path || window.currentProjectPath || '';
      const state = readUIState(project);
      if (!state.openFiles || state.openFiles.length === 0) {
        clearTimeout(safety);
        finish();
        return;
      }
      const allowed = p => /\.(tsl|png|wav)$/i.test(p || '');
      const filesToOpen = state.openFiles.filter(allowed);
      const active = filesToOpen.includes(state.currentFile) ? state.currentFile : null;

      // While restoring, opening files must not hide a restored docs view
      window._restoringFiles = true;

      async function openNext(i) {
        if (i >= filesToOpen.length) {
          if (active) {
            window.editor.openFile(active, window.editor.getFileContent(active));
          }
          clearTimeout(safety);
          finish();
          return;
        }
        try {
          if (window.editor.isImageFile && window.editor.isImageFile(filesToOpen[i])) {
            window.editor.openFile(filesToOpen[i]);
          } else if (window.editor.isAudioFile && window.editor.isAudioFile(filesToOpen[i])) {
            window.editor.openFile(filesToOpen[i]);
          } else {
            const resp = await fetch('/api/files/read', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ project: project, path: filesToOpen[i] })
            });
            const data = await resp.json();
            if (!data.error && data.content !== undefined) {
              window.editor.openFile(filesToOpen[i], data.content);
            }
          }
        } catch (e) {}
        openNext(i + 1);
      }

      openNext(0);
    } catch (e) {
      clearTimeout(safety);
      finish();
    }
  });
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Preview lives in the editor tab strip beside project files/tools. The View
// menu item toggles the tab open/closed; the iframe stays mounted while hidden.
function initPreviewTab() {
  const editorTabs = document.getElementById('editor-tabs');
  const previewView = document.getElementById('preview-tab-content');
  if (!editorTabs || !previewView) return;
  const hotReloadBtn = document.getElementById('hot-reload-toggle');
  const popOutBtn = document.getElementById('preview-popout');
  const menuItem = document.querySelector('.dropdown-item[data-action="toggle-preview"]');

  function label() {
    const key = 'panel.preview';
    if (window.TmgI18n && typeof window.TmgI18n.t === 'function') return window.TmgI18n.t(key, 'Preview');
    return 'Preview';
  }
  function isOpen() { return !!document.getElementById('preview-tab'); }
  function isActive() {
    const tab = document.getElementById('preview-tab');
    return !!(tab && tab.classList.contains('active') && previewView.classList.contains('active'));
  }
  function syncHeader() {
    const active = isActive();
    if (hotReloadBtn) hotReloadBtn.style.display = active ? '' : 'none';
    if (popOutBtn) popOutBtn.style.display = active ? '' : 'none';
    if (menuItem) menuItem.classList.toggle('active', isOpen());
  }
  function ensureTab() {
    let tab = document.getElementById('preview-tab');
    if (tab) return tab;
    tab = document.createElement('div');
    tab.id = 'preview-tab';
    tab.className = 'editor-tab preview-file-tab';
    tab.title = label();
    tab.innerHTML = '<span class="editor-tab-name"></span><span class="editor-tab-close">&times;</span>';
    tab.querySelector('.editor-tab-name').textContent = label();
    tab.addEventListener('click', (event) => {
      if (event.target.classList.contains('editor-tab-close')) {
        event.stopPropagation();
        closePreviewTab();
        return;
      }
      activatePreviewTab();
    });
    editorTabs.appendChild(tab);
    syncHeader();
    if (window.refreshEditorTabsMenu) window.refreshEditorTabsMenu();
    return tab;
  }
  function activatePreviewTab(opts) {
    const tab = ensureTab();
    editorTabs.querySelectorAll('.editor-tab').forEach(t => t.classList.toggle('active', t === tab));
    if (window.showPreviewTabView) window.showPreviewTabView();
    syncHeader();
    if (!opts || !opts.noSave) saveUIState();
  }
  function hidePreviewForFile() {
    previewView.classList.remove('active');
    const tab = document.getElementById('preview-tab');
    if (tab) tab.classList.remove('active');
    syncHeader();
  }
  function closePreviewTab(opts) {
    const tab = document.getElementById('preview-tab');
    if (!tab) { syncHeader(); return; }
    const wasActive = tab.classList.contains('active') && previewView.classList.contains('active');
    tab.remove();
    previewView.classList.remove('active');
    syncHeader();
    if (window.refreshEditorTabsMenu) window.refreshEditorTabsMenu();
    if (wasActive && (!opts || !opts.silent)) {
      const current = window.editor && window.editor.currentFile;
      const fileTab = current ? Array.from(editorTabs.querySelectorAll('.editor-tab:not(.preview-file-tab):not(.docs-file-tab)')).find(t => t.title === current) : null;
      if (fileTab) fileTab.click();
      else if (window.onFileActivated) window.onFileActivated();
      else if (window.restoreEditorView) window.restoreEditorView();
    }
    if (!opts || !opts.noSave) saveUIState();
  }
  function openPreviewTab(activate, opts) {
    ensureTab();
    if (activate) activatePreviewTab(opts);
    else {
      syncHeader();
      if (!opts || !opts.noSave) saveUIState();
    }
  }
  function togglePreviewTab() {
    if (isOpen()) closePreviewTab();
    else openPreviewTab(true);
  }
  function refreshLabel() {
    const tab = document.getElementById('preview-tab');
    if (!tab) return;
    tab.title = label();
    const name = tab.querySelector('.editor-tab-name');
    if (name) name.textContent = label();
  }

  window.ensurePreviewTab = () => ensureTab();
  window.openPreviewTab = openPreviewTab;
  window.activatePreviewTab = activatePreviewTab;
  window.closePreviewTab = closePreviewTab;
  window.togglePreviewTab = togglePreviewTab;
  window.isPreviewTabOpen = isOpen;
  window.isPreviewActive = isActive;
  window.hidePreviewForFile = hidePreviewForFile;
  window.getPreviewTabState = () => ({ open: isOpen(), active: isActive() });
  window.refreshPreviewTabLabel = refreshLabel;

  // Default state matches the old always-present Preview tab (not activated).
  ensureTab();
  syncHeader();
}

function initDocsView() {
  function tr(key, fallback, vars) {
    const i18n = window.TmgI18n;
    if (!i18n) return fallback;
    return vars && i18n.format ? i18n.format(key, vars, fallback) : i18n.t(key, fallback);
  }
  const docsView = document.getElementById('docs-view'); // tool overlay in editor area
  const previewView = document.getElementById('preview-tab-content'); // Preview tab overlay in editor area
  const rightDocsView = document.getElementById('right-docs-view') || docsView;
  const rightDocsTabContent = document.getElementById('docs-tab-content');
  const editorTabsBar = document.getElementById('editor-tabs');
  const editorWrapper = document.getElementById('editor-wrapper');
  const editorPlaceholder = document.getElementById('editor-placeholder');
  const lineNumbers = document.getElementById('line-numbers');
  if (!docsView || !rightDocsView) return;

  let cachedDocs = {};
  const docsPages = new Map();
  let activeDocs = null; // active doc in the right sidebar
  let activeTool = null; // active tool overlay in the editor area

  // ----- Docs as file tabs (TSL / TME / API open like files in the tab bar) -----
  const DOCS_TAB_NAMES = {
    tsl: 'TSL Docs', tme: 'TME Docs', api: 'API Docs', usage: 'Usage Docs',
    sound: 'Sound Tool Docs',
    'tool-pixel': 'Pixel Tool', 'tool-map': 'Tile Map', 'tool-tileset': 'Tile Set', 'tool-sound': 'Sound Tool'
  };
  const DOCS_TAB_KEYS = {
    tsl: 'menu.docsTsl', tme: 'menu.docsTme', api: 'menu.docsApi', usage: 'menu.docsUsage',
    sound: 'menu.docsSound', 'tool-pixel': 'menu.pixelEditor', 'tool-map': 'menu.tileMap',
    'tool-tileset': 'menu.tileSet', 'tool-sound': 'menu.soundTool'
  };
  function docsTabName(type) {
    return tr(DOCS_TAB_KEYS[type] || '', DOCS_TAB_NAMES[type] || type);
  }

  // Tool menu items: the tool page itself, shown as a full-size iframe in
  // the same place the docs view lives (served from the repo's tool/).
  const TOOL_FRAMES = {
    'tool-pixel': '/tool/pixel/index.html',
    'tool-map': '/tool/map/index.html',
    'tool-tileset': '/tool/tileset/index.html',
    'tool-sound': '/tool/sound/index.html'
  };

  // Embedded tools (the pixel editor) keep their state in the open project's
  // own files. Give them a synchronous flush before their frame is swapped
  // out — a postMessage would land only after currentProjectPath had already
  // been cleared on Close Project.
  function flushToolFrames() {
    if (!docsView) return;
    docsView.querySelectorAll('iframe').forEach(frame => {
      try {
        const w = frame.contentWindow;
        if (w && typeof w.tmgFlushProjectState === 'function') {
          const pending = w.tmgFlushProjectState();
          if (pending && typeof pending.catch === 'function') pending.catch(() => {});
        }
      } catch (e) { /* other-origin frame, or already gone */ }
    });
  }

  function setToolStatusVisible(visible) {
    document.body.classList.toggle('pixel-tool-active', !!visible);
  }

  function restoreEditorView() {
    flushToolFrames();
    setToolStatusVisible(false);
    docsView.classList.remove('active');
    if (window.hidePreviewForFile) window.hidePreviewForFile();
    else if (previewView) previewView.classList.remove('active');
    const codeEditor = document.getElementById('code-editor');
    if (window.editor && window.editor.currentFile) {
      editorWrapper.classList.add('active');
      lineNumbers.style.display = '';
      if (codeEditor) codeEditor.disabled = false;
    } else {
      editorWrapper.classList.remove('active');
      lineNumbers.style.display = 'none';
      editorPlaceholder.style.display = 'flex';
      if (codeEditor) codeEditor.disabled = true;
    }
  }

  function syncDocsMenuActive() {
    document.querySelectorAll('.dropdown-item[data-docs]').forEach(b => {
      const type = b.dataset.docs;
      const active = TOOL_FRAMES[type] ? activeTool === type : activeDocs === type;
      b.classList.toggle('active', active);
    });
  }

  function ensureToolTab(type) {
    if (!editorTabsBar) return null;
    let tab = document.getElementById('docs-tab-' + type);
    if (!tab) {
      tab = document.createElement('div');
      tab.id = 'docs-tab-' + type;
      tab.className = 'editor-tab docs-file-tab';
      tab.title = docsTabName(type);
      tab.dataset.docsType = type;
      tab.innerHTML = '<span class="editor-tab-name">' + escapeHtml(docsTabName(type)) + '</span><span class="editor-tab-close">&times;</span>';
      tab.addEventListener('click', (e) => {
        if (e.target.classList.contains('editor-tab-close')) {
          e.stopPropagation();
          closeDocsTab(type);
        } else {
          showDocs(type);
          saveUIState();
        }
      });
      editorTabsBar.appendChild(tab);
    }
    return tab;
  }

  function ensureSideDocTab(type) {
    const tabsBar = document.getElementById('right-panel-tabs') || document.querySelector('.right-panel-tabs');
    if (!tabsBar) return null;
    let tab = document.getElementById('docs-tab-' + type);
    if (!tab) {
      tab = document.createElement('div');
      tab.id = 'docs-tab-' + type;
      tab.className = 'right-tab docs-right-tab docs-file-tab';
      tab.title = docsTabName(type);
      tab.dataset.docsType = type;
      tab.innerHTML = '<span class="right-tab-name">' + escapeHtml(docsTabName(type)) + '</span><span class="right-tab-close" title="Close">&times;</span>';
      tab.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target.closest('.right-tab-close')) {
          closeDocsTab(type);
        } else {
          showDocs(type);
          saveUIState();
        }
      });
      tabsBar.appendChild(tab);
    }
    return tab;
  }

  function ensureDocsTab(type) {
    return TOOL_FRAMES[type] ? ensureToolTab(type) : ensureSideDocTab(type);
  }

  function activateFileTab() {
    if (!window.editor || !window.editor.currentFile) return;
    document.querySelectorAll('.editor-tabs .editor-tab').forEach(t => {
      t.classList.toggle('active', t.title === window.editor.currentFile);
    });
  }

  // Right-panel docs tabs live next to Explorer / Preview (same strip).
  window.setActiveRightDoc = function (type) {
    activeDocs = type && !TOOL_FRAMES[type] ? type : null;
    if (rightDocsView !== docsView) {
      rightDocsView.classList.toggle('active', !!activeDocs);
    } else {
      docsView.classList.toggle('active', !!(activeDocs || activeTool));
    }
    syncDocsMenuActive();
  };
  window.tmgDocsState = () => ({ activeDocs, activeTool });
  window.closeDocsTab = closeDocsTab;

  // Close one docs view + its tab (via the tab X — the View menu never closes)
  function closeDocsTab(type) {
    const tab = document.getElementById('docs-tab-' + type);
    if (tab) tab.remove();
    if (TOOL_FRAMES[type]) {
      flushToolFrames();
      const page = docsPages.get(type);
      if (page) {
        page.element.remove();
        docsPages.delete(type);
      }
      if (activeTool === type) {
        activeTool = null;
        restoreEditorView();
        activateFileTab();
      }
      syncDocsMenuActive();
      saveUIState();
      return;
    }
    const page = docsPages.get(type);
    if (page) page.element.hidden = true;
    if (activeDocs === type) {
      activeDocs = null;
      if (rightDocsView !== docsView) rightDocsView.classList.remove('active');
      if (window.activateStaticRightTab) window.activateStaticRightTab('explorer', { noSave: true });
      syncDocsMenuActive();
    }
    saveUIState();
  }

  // A code file became active: hide any tool/preview overlay in the editor,
  // but keep docs sidebar tabs mounted in the right panel.
  function hideToolForFile() {
    const hadTool = !!activeTool;
    restoreEditorView();
    if (hadTool) {
      activeTool = null;
      syncDocsMenuActive();
    }
    activateFileTab();
    saveUIState();
  }

  // All file tabs were closed (project switch): drop docs/tool tabs too
  function closeAllDocsTabs() {
    const activeRight = document.querySelector('.right-tab.active');
    const wasDocsActive = !!(activeRight && activeRight.classList.contains('docs-right-tab'));
    restoreEditorView();
    activeDocs = null;
    activeTool = null;
    syncDocsMenuActive();
    docsPages.clear();
    docsView.replaceChildren();
    if (rightDocsView !== docsView) rightDocsView.replaceChildren();
    if (rightDocsView !== docsView) rightDocsView.classList.remove('active');
    document.querySelectorAll('.docs-file-tab').forEach(t => t.remove());
    if (window.closePreviewTab) window.closePreviewTab({ silent: true, noSave: true });
    else if (previewView) previewView.classList.remove('active');
    if (rightDocsTabContent) rightDocsTabContent.classList.remove('active');
    if (wasDocsActive && window.activateStaticRightTab) {
      window.activateStaticRightTab('explorer', { noSave: true });
    }
  }

  window.showPreviewTabView = function() {
    flushToolFrames();
    docsView.classList.remove('active');
    activeTool = null;
    syncDocsMenuActive();
    setToolStatusVisible(false);
    editorWrapper.classList.remove('active');
    lineNumbers.style.display = 'none';
    editorPlaceholder.style.display = 'none';
    const codeEditor = document.getElementById('code-editor');
    if (codeEditor) codeEditor.disabled = true;
    if (previewView) previewView.classList.add('active');
  };
  window.restoreEditorView = restoreEditorView;
  window.onFileActivated = hideToolForFile;
  window.onAllTabsClosed = closeAllDocsTabs;
  // ---------------------------------------------------------------------------

  function fetchDocs(type) {
    const lang = window.TmgI18n?.code || 'en';
    const cacheKey = type + '_raw_' + lang;
    if (!cachedDocs[cacheKey]) {
      // Cache pending requests too, so rapid clicks share one load.
      cachedDocs[cacheKey] = (async () => {
        if (type === 'usage') {
          let response = await fetch('usage-docs' + (lang === 'en' ? '' : '.' + encodeURIComponent(lang)) + '.html');
          if (response.status === 404 && lang !== 'en') response = await fetch('usage-docs.html');
          if (!response.ok) throw new Error('Usage docs request failed');
          const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
          return (doc.querySelector('.docs-content') || doc.body).innerHTML;
        }
        if (!['tme', 'tsl', 'sound'].includes(type)) throw new Error('Unknown documentation type: ' + type);
        let response;
        if (type === 'sound') {
          response = await fetch('/docs/sound.json' + (lang === 'en' ? '' : '?lang=' + encodeURIComponent(lang)));
        } else {
          response = await fetch('/docs/' + type + (lang === 'en' ? '' : '.' + encodeURIComponent(lang)) + '.json');
          if (response.status === 404 && lang !== 'en') response = await fetch('/docs/' + type + '.json');
        }
        if (!response.ok) throw new Error('Docs request failed: ' + response.status);
        const data = await response.json();
        if (!data || typeof data.html !== 'string') throw new Error('Invalid docs data');
        return data.html;
      })().catch(error => { delete cachedDocs[cacheKey]; throw error; });
    }
    return cachedDocs[cacheKey];
  }

  function showTool(type) {
    flushToolFrames();
    if (window.hidePreviewForFile) window.hidePreviewForFile();
    docsView.classList.add('active');
    editorWrapper.classList.remove('active');
    lineNumbers.style.display = 'none';
    editorPlaceholder.style.display = 'none';
    const codeEditor = document.getElementById('code-editor');
    if (codeEditor) codeEditor.disabled = true;
    activeTool = type;
    syncDocsMenuActive();
    setToolStatusVisible(type === 'tool-pixel');
    const tab = ensureToolTab(type);
    if (tab) {
      editorTabsBar.querySelectorAll('.editor-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
    }
    let page = docsPages.get(type);
    if (!page) {
      const element = document.createElement('section');
      element.className = 'docs-page';
      element.dataset.docsType = type;
      docsView.appendChild(element);
      page = { element, loading: null };
      docsPages.set(type, page);
    }
    docsPages.forEach((entry, key) => {
      if (entry.element.parentElement === docsView) entry.element.hidden = key !== type;
    });
    docsView.querySelectorAll('.custom-dropdown-menu.open').forEach(menu => menu.classList.remove('open'));
    if (!page.loading) {
      page.element.innerHTML = '<p class="docs-load-message">' + tr('docs.loading', 'Loading...') + '</p>';
      page.loading = renderDocs(type, page.element).catch(() => {
        page.loading = null;
        if (page.element.isConnected) page.element.innerHTML = '<p class="docs-load-message docs-load-error">' + escapeHtml(tr('docs.loadError', 'Failed to load docs. Click the tab to retry.')) + '</p>';
      });
    }
    return page.loading;
  }

  function showSideDoc(type) {
    const tab = ensureSideDocTab(type);
    if (tab && window.activateRightPanelTab) {
      window.activateRightPanelTab(tab, { noSave: true });
    } else {
      document.querySelectorAll('.right-tab').forEach(t => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.right-tab-content').forEach(c => c.classList.toggle('active', c.id === 'docs-tab-content'));
      if (window.updateRightHeaderButtons) window.updateRightHeaderButtons();
    }
    const rightPanel = document.getElementById('right-panel');
    const rightHandle = document.getElementById('editor-resize');
    if (rightPanel && rightPanel.classList.contains('hidden')) {
      rightPanel.classList.remove('hidden');
      if (rightHandle) rightHandle.classList.remove('hidden');
    }
    activeDocs = type;
    rightDocsView.classList.add('active');
    syncDocsMenuActive();
    let page = docsPages.get(type);
    if (!page) {
      const element = document.createElement('section');
      element.className = 'docs-page';
      element.dataset.docsType = type;
      rightDocsView.appendChild(element);
      page = { element, loading: null };
      docsPages.set(type, page);
    }
    docsPages.forEach((entry, key) => {
      if (entry.element.parentElement === rightDocsView) entry.element.hidden = key !== type;
    });
    rightDocsView.querySelectorAll('.custom-dropdown-menu.open').forEach(menu => menu.classList.remove('open'));
    if (!page.loading) {
      page.element.innerHTML = '<p class="docs-load-message">' + tr('docs.loading', 'Loading...') + '</p>';
      page.loading = renderDocs(type, page.element).catch(() => {
        page.loading = null;
        if (page.element.isConnected) page.element.innerHTML = '<p class="docs-load-message docs-load-error">' + escapeHtml(tr('docs.loadError', 'Failed to load docs. Click the tab to retry.')) + '</p>';
      });
    }
    return page.loading;
  }

  function showDocs(type) {
    if (!DOCS_TAB_NAMES[type]) return Promise.resolve();
    return TOOL_FRAMES[type] ? showTool(type) : showSideDoc(type);
  }

  // Keep pages mounted to preserve their scroll position, topic and filters.
  async function renderDocs(type, docsView) {
    // Tool pages render as an iframe right here — no topic bar, no lang toggle
    if (TOOL_FRAMES[type]) {
      const toolSrc = TOOL_FRAMES[type] + (window.currentProjectPath
        ? '?project=' + encodeURIComponent(window.currentProjectPath) : '');
      docsView.innerHTML = '<div class="tool-frame-wrap"><iframe class="tool-frame" src="' +
        toolSrc + '" title="' + DOCS_TAB_NAMES[type] + '"></iframe></div>';
      return;
    }

    if (type === 'api') {
      try {
        const docsLang = window.TmgI18n?.code || 'en';
        const apiQuery = docsLang === 'en' ? '' : '?lang=' + encodeURIComponent(docsLang);
        const responses = await Promise.all([
          fetch('/api/tsl-api/items' + apiQuery), fetch('/api/tme-api/items' + apiQuery)
        ]);
        if (responses.some(response => !response.ok)) throw new Error('API docs request failed');
        const [tslData, tmeData] = await Promise.all(responses.map(response => response.json()));
        if (!docsView.isConnected) return;

        function getDesc(obj) {
          if (!obj) return '';
          if (typeof obj === 'string') return obj;
          return obj[docsLang] || obj.en || '';
        }

        function renderItem(item, section) {
          const desc = item.description || {};
          const rd = item.returnDesc || {};
          const rtLabel = tr('docs.apiReturns', 'Returns');
          const noReturn = tr('docs.apiNoReturn', 'No return value');
          let h = '<div class="api-entry" data-section="' + section + '" data-search="' + escapeHtml(item.name).toLowerCase() + ' ' + escapeHtml(getDesc(desc)).toLowerCase() + '">';
          h += '<div class="api-header"><code class="api-name">' + escapeHtml(item.name) + '</code></div>';
          if (item.signature) h += '<div class="api-sig"><code>' + escapeHtml(item.signature) + '</code></div>';
          h += '<div class="api-desc">' + escapeHtml(getDesc(desc)) + '</div>';
          h += '<div class="api-return">' + rtLabel + ': ' + escapeHtml(getDesc(rd) || noReturn) + '</div>';
          if (item.parameters && item.parameters.length > 0) {
            const thLabel = tr('docs.apiParameter', 'Parameter');
            const thType = tr('docs.apiType', 'Type');
            const thReq = tr('docs.apiRequired', 'Required');
            const thDesc = tr('docs.apiDescription', 'Description');
            h += '<table class="api-params"><tr><th>' + thLabel + '</th><th>' + thType + '</th><th>' + thReq + '</th><th>' + thDesc + '</th></tr>';
            for (const p of item.parameters) {
              const reqLabel = p.required ? tr('docs.apiYes', 'Yes') : tr('docs.apiNo', 'No');
              const pDesc = p.description || {};
              h += '<tr><td><code>' + escapeHtml(p.name) + '</code></td><td>' + escapeHtml(p.type) + '</td><td>' + reqLabel + '</td><td>' + escapeHtml(getDesc(pDesc)) + '</td></tr>';
            }
            h += '</table>';
          }
          h += '</div>';
          return h;
        }

        let html = '<div class="docs-topic-bar">';
        html += '<input type="text" id="api-search" class="api-search" placeholder="' + tr('docs.apiSearchPlaceholder', 'Search commands...') + '">';
        html += '<div class="api-filter">';
        html += '<button class="api-filter-btn active" data-filter="all">' + tr('docs.apiAll', 'All') + '</button>';
        html += '<button class="api-filter-btn" data-filter="tsl">TSL</button>';
        html += '<button class="api-filter-btn" data-filter="tme">TME</button>';
        html += '</div>';
        html += '</div>';

        const tslItems = tslData.items || [];
        const tmeItems = tmeData.items || [];

        if (tslItems.length > 0) {
          html += '<div class="api-section-title" data-section="tsl">TSL - Time Scripting Language</div>';
          for (const item of tslItems) html += renderItem(item, 'tsl');
        }
        if (tmeItems.length > 0) {
          html += '<div class="api-section-title" data-section="tme">TME - Time Mini Engine</div>';
          for (const item of tmeItems) html += renderItem(item, 'tme');
        }

        docsView.innerHTML = '<div class="docs-page-body api-docs">' + html + '</div>';
        docsView.prepend(docsView.querySelector('.docs-topic-bar'));

        const apiSearch = docsView.querySelector('#api-search');
        function applyApiFilters() {
          const query = apiSearch.value.toLowerCase();
          const filter = docsView.querySelector('.api-filter-btn.active').dataset.filter;
          docsView.querySelectorAll('.api-entry').forEach(entry => {
            entry.hidden = (filter !== 'all' && entry.dataset.section !== filter)
              || (query && !entry.dataset.search.includes(query));
          });
          docsView.querySelectorAll('.api-section-title').forEach(section => {
            section.hidden = !Array.from(docsView.querySelectorAll('.api-entry')).some(entry =>
              entry.dataset.section === section.dataset.section && !entry.hidden);
          });
        }
        apiSearch.addEventListener('input', applyApiFilters);
        docsView.querySelectorAll('.api-filter-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            docsView.querySelectorAll('.api-filter-btn').forEach(button => button.classList.remove('active'));
            btn.classList.add('active');
            applyApiFilters();
          });
        });
      } catch (error) {
        throw error;
      }
      return;
    }

    const rawContent = await fetchDocs(type);
    if (!docsView.isConnected) return;

    docsView.innerHTML = '<div class="docs-page-body">' + rawContent + '</div>';

    const allTopics = [];
    const seenIds = {};
    docsView.querySelectorAll('.docs-page-body h2, .docs-page-body h3').forEach(h => {
      let id = h.textContent.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9\-]/g, '');
      if (!id) id = 'topic-' + allTopics.length;
      if (seenIds[id]) {
        let counter = 2;
        while (seenIds[id + '-' + counter]) counter++;
        id = id + '-' + counter;
      }
      seenIds[id] = true;
      id = type + '-' + id;
      h.id = id;
      allTopics.push({ id: id, text: h.textContent.trim(), tag: h.tagName });
    });

    const h2Topics = allTopics.filter(t => t.tag === 'H2');
    let topicBarHtml = '<div class="docs-topic-bar">';
    topicBarHtml += '<div class="custom-dropdown">';
    topicBarHtml += '<button class="custom-dropdown-btn">' + escapeHtml(h2Topics[0] ? h2Topics[0].text : 'Topics') + '</button>';
    topicBarHtml += '<div class="custom-dropdown-menu">';
    h2Topics.forEach((t, i) => {
      topicBarHtml += '<div class="custom-dropdown-item' + (i === 0 ? ' active' : '') + '" data-id="' + t.id + '">' + escapeHtml(t.text) + '</div>';
    });
    topicBarHtml += '</div></div>';
    topicBarHtml += '</div>';
    docsView.insertAdjacentHTML('afterbegin', topicBarHtml);

    const ddBtn = docsView.querySelector('.custom-dropdown-btn');
    const ddMenu = docsView.querySelector('.custom-dropdown-menu');
    ddBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      ddMenu.classList.toggle('open');
    });
    ddMenu.querySelectorAll('.custom-dropdown-item').forEach(item => {
      item.addEventListener('click', () => {
        ddBtn.textContent = item.textContent;
        ddMenu.querySelectorAll('.custom-dropdown-item').forEach(i => i.classList.remove('active'));
        item.classList.add('active');
        ddMenu.classList.remove('open');
        const id = item.getAttribute('data-id');
        if (id) {
          const el = docsView.querySelector('#' + id);
          const content = docsView.querySelector('.docs-page-body');
          if (el) content.scrollTo({
            top: content.scrollTop + el.getBoundingClientRect().top - content.getBoundingClientRect().top,
            behavior: 'smooth'
          });
        }
      });
    });
  }

  document.addEventListener('click', () => {
    document.querySelectorAll('.docs-view .custom-dropdown-menu.open').forEach(menu => menu.classList.remove('open'));
  });

  window.addEventListener('tmg-language-change', () => {
    const openTabs = Array.from(document.querySelectorAll('.docs-file-tab'))
      .map(tab => tab.id.replace(/^docs-tab-/, ''))
      .filter(type => DOCS_TAB_NAMES[type]);
    const currentDoc = activeDocs;
    const currentTool = activeTool;
    if (!openTabs.length) return;
    cachedDocs = {};
    closeAllDocsTabs();
    window.restoreDocsTabs(openTabs, currentDoc, currentTool);
  });

  // View menu = add/open only: clicking never closes docs (close via tab X)
  document.querySelectorAll('.dropdown-item[data-docs]').forEach(btn => {
    btn.addEventListener('click', () => {
      const type = btn.getAttribute('data-docs');
      showDocs(type);
      saveUIState();
    });
  });

  window.showDocs = showDocs;

  // Re-opens every docs/tool tab saved for this project plus the view that
  // was on top — used by applyUIState after a reload so the tool windows
  // (Pixel Editor, Tile Map) survive a refresh instead of only docs pages.
  window.restoreDocsTabs = function (types, activeType, activeToolType) {
    const list = (Array.isArray(types) ? types : []).filter(t => DOCS_TAB_NAMES[t]);
    const activeDoc = activeType && DOCS_TAB_NAMES[activeType] && !TOOL_FRAMES[activeType] ? activeType : null;
    const activeToolRequested = activeToolType && TOOL_FRAMES[activeToolType]
      ? activeToolType
      : (activeType && TOOL_FRAMES[activeType] ? activeType : null);
    if (activeDoc && list.indexOf(activeDoc) === -1) list.push(activeDoc);
    if (activeToolRequested && list.indexOf(activeToolRequested) === -1) list.push(activeToolRequested);
    if (!list.length) return Promise.resolve();
    // Background tabs only need their tab; visible views open last.
    list.forEach(t => ensureDocsTab(t));
    const jobs = [];
    if (activeDoc) jobs.push(Promise.resolve(showDocs(activeDoc)));
    if (activeToolRequested) jobs.push(Promise.resolve(showDocs(activeToolRequested)));
    if (!activeDoc && !activeToolRequested) {
      document.querySelectorAll('.editor-tabs .docs-file-tab').forEach(t => t.classList.remove('active'));
      activateFileTab();
      syncDocsMenuActive();
    }
    return Promise.all(jobs);
  };
}
