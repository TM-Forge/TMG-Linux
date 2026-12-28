// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

(function() {
  const previewFrame = document.getElementById('preview-frame');
  const previewPlaceholder = document.getElementById('preview-placeholder');

  // Pop-out window (detached preview). Kept as a reference so Hot Reload
  // and Stop know where the game currently lives.
  let poppedWindow = null;
  let currentUrl = '';
  let popPoll = null;

  // Put the game back into the in-panel frame (used when the pop-out window
  // is closed by the user). Navigates explicitly — the frame was detached to
  // about:blank, so relying on the src attribute alone may not reload.
  function restoreToPanel() {
    if (!currentUrl) return;
    if (window.openPreviewTab) window.openPreviewTab(true);
    previewFrame.style.display = 'block';
    previewPlaceholder.style.display = 'none';
    try {
      previewFrame.contentWindow.location.href = currentUrl;
    } catch (e) {
      previewFrame.src = currentUrl;
    }
  }

  function stopPopPoll() {
    if (popPoll) {
      clearInterval(popPoll);
      popPoll = null;
    }
  }

  // Closing the pop-out window must bring the preview back by itself —
  // watch the window so the panel restores even without another action.
  function startPopPoll() {
    if (popPoll) return;
    popPoll = setInterval(function() {
      if (!poppedWindow) {
        stopPopPoll();
        return;
      }
      if (poppedWindow.closed) {
        poppedAlive(); // detects the close + restores the panel
      }
    }, 400);
  }

  function poppedAlive() {
    if (poppedWindow && poppedWindow.closed) {
      poppedWindow = null;
      stopPopPoll();
      restoreToPanel();
    }
    return !!poppedWindow;
  }

  function showInPanel(url) {
    previewFrame.src = url;
    previewFrame.style.display = 'block';
    previewPlaceholder.style.display = 'none';
  }

  function showPlaceholder(text) {
    previewFrame.style.display = 'none';
    previewPlaceholder.textContent = text;
    previewPlaceholder.style.display = 'flex';
  }

  function loadPreview(url) {
    currentUrl = url;
    if (window.openPreviewTab) window.openPreviewTab(true);
    if (poppedAlive()) {
      try {
        poppedWindow.location.href = url;
        showPlaceholder('Preview opened in a separate window');
        return;
      } catch (e) {
        poppedWindow = null; /* unreachable window: fall through to panel */
      }
    }
    showInPanel(url);
  }

  function clearPreview() {
    stopPopPoll();
    if (poppedWindow) {
      try { poppedWindow.close(); } catch (e) {}
      poppedWindow = null;
    }
    currentUrl = '';
    previewFrame.src = 'about:blank';
    previewFrame.style.display = 'none';
    previewPlaceholder.textContent = 'No preview available';
    previewPlaceholder.style.display = 'flex';
  }

  function reloadPreview() {
    if (poppedAlive()) {
      poppedWindow.location.reload();
      return;
    }
    if (previewFrame.style.display === 'none') return;
    try {
      const win = previewFrame.contentWindow;
      if (win && win.location && win.location.href !== 'about:blank') {
        win.location.reload();
        return;
      }
    } catch (e) { /* cross-origin: fall through to src reset */ }
    const src = previewFrame.getAttribute('src');
    previewFrame.setAttribute('src', src);
  }

  function isRunning() {
    if (poppedAlive()) return true;
    const src = previewFrame.getAttribute('src');
    return previewFrame.style.display !== 'none' && src && src !== 'about:blank';
  }

  // Move the running game into its own browser window. The in-panel frame
  // is detached so only one instance of the game keeps running.
  // Returns: 'popped' | 'already-open' | 'not-running' | 'blocked'.
  function popOut() {
    const url = currentUrl || previewFrame.getAttribute('src') || '';
    if (!url || url === 'about:blank') return 'not-running';
    if (poppedAlive()) {
      poppedWindow.focus();
      return 'already-open';
    }
    const w = window.open(url, 'tmg-game-preview');
    if (!w) return 'blocked';
    poppedWindow = w;
    startPopPoll();
    try {
      previewFrame.contentWindow.location.replace('about:blank');
    } catch (e) {
      previewFrame.src = 'about:blank';
    }
    showPlaceholder('Preview opened in a separate window');
    return 'popped';
  }

  window.preview = {
    loadPreview: loadPreview,
    clearPreview: clearPreview,
    reloadPreview: reloadPreview,
    isRunning: isRunning,
    popOut: popOut
  };

  // Pop out button lives in the editor header while the Preview tab is active.
  const popoutBtn = document.getElementById('preview-popout');
  if (popoutBtn) {
    popoutBtn.addEventListener('click', function() {
      const r = popOut();
      if (r === 'not-running') {
        addOutput('No preview running. Run the game first.', 'info');
      } else if (r === 'blocked') {
        addOutput('Popup blocked — allow popups to open the preview in a separate window.', 'stderr');
      }
    });
  }
})();
