// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

(function() {
  let hotReloadEnabled = false;
  let lastHotReloadTime = 0;
  let hotReloadQueue = [];
  let isHotReloading = false;

  window.hotReloadEnabled = function() {
    return hotReloadEnabled;
  };

  window.setHotReloadEnabled = function(enabled) {
    hotReloadEnabled = !!enabled;
    if (window.hotReload) window.hotReload.enabled = hotReloadEnabled;
    if (hotReloadEnabled) {
      addOutput('Hot Reload enabled. Ctrl+S will build and reload preview.', 'info');
    } else {
      addOutput('Hot Reload disabled.', 'info');
    }
  };

  let reloadTimer = null;

  window.hotReloadSave = function(filePath) {
    if (!hotReloadEnabled) return;
    if (!window.currentProjectPath) return;

    // Queue the file (dedupe) — nothing is dropped, rapid saves coalesce.
    if (hotReloadQueue.indexOf(filePath) === -1) {
      hotReloadQueue.push(filePath);
    }
    if (isHotReloading || reloadTimer) return;

    // Debounce: at most one build per 2 seconds, trailing edge.
    const wait = Math.max(0, 2000 - (Date.now() - lastHotReloadTime));
    reloadTimer = setTimeout(() => {
      reloadTimer = null;
      performHotReload();
    }, wait);
  };

  function performHotReload() {
    if (hotReloadQueue.length === 0) {
      isHotReloading = false;
      return;
    }

    isHotReloading = true;
    hotReloadQueue.splice(0);
    lastHotReloadTime = Date.now();
    addOutput('Hot Reload: Building...', 'info');

    // Build the project using postSSE
    postSSE('/api/build', { project: window.currentProjectPath }, (data) => {
      if (data.type === 'stdout') {
        addOutput(data.data, 'stdout');
      } else if (data.type === 'stderr') {
        addOutput(data.data, 'stderr');
      } else if (data.type === 'info') {
        addOutput(data.data, 'info');
      } else if (data.type === 'error') {
        addOutput(data.data, 'stderr');
        addOutput('Hot Reload: Build failed.', 'error');
        isHotReloading = false;
        // Process remaining files in queue
        setTimeout(performHotReload, 1000);
      } else if (data.type === 'end') {
        const result = JSON.parse(data.data);
        if (result.success) {
          addOutput('Hot Reload: Build successful. Reloading preview...', 'stdout');
          reloadPreview();
          isHotReloading = false;
          // Process remaining files in queue
          setTimeout(performHotReload, 1000);
        } else {
          addOutput('Hot Reload: Build failed with exit code ' + (result.code || 'unknown'), 'stderr');
          isHotReloading = false;
          // Process remaining files in queue
          setTimeout(performHotReload, 1000);
        }
      }
    }, () => {
      isHotReloading = false;
      // Process remaining files in queue
      setTimeout(performHotReload, 1000);
    }, (err) => {
      addOutput('Hot Reload: Build connection error.', 'stderr');
      isHotReloading = false;
      // Process remaining files in queue
      setTimeout(performHotReload, 1000);
    });
  }

  function reloadPreview() {
    // Preview never started (or was cleared) -> auto-run the game instead of
    // silently doing nothing on save.
    if (window.preview && window.preview.isRunning && !window.preview.isRunning()) {
      addOutput('Hot Reload: Preview not running. Starting game...', 'info');
      if (window.runGame) {
        window.runGame();
      }
      return;
    }
    if (window.preview && window.preview.reloadPreview) {
      window.preview.reloadPreview();
    }
  }

  // Initialize
  window.hotReload = {
    enabled: false,
    toggle: function() {
      window.setHotReloadEnabled(!hotReloadEnabled);
    }
  };
})();
