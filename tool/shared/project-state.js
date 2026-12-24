// Owner: Time And Time Studio
// Drafts belong to the open project, including when a tool runs in an iframe.
export async function openProjectState(filename, { legacy = {}, discard = [] } = {}) {
  await window.TmgJsonState.ready;
  let project = '';
  if (window.parent !== window && 'currentProjectPath' in window.parent) {
    project = String(window.parent.currentProjectPath || '');
  } else {
    const response = await fetch('/api/project/current');
    if (response.ok) project = String((await response.json()).path || '');
  }
  let data = {}, dirty = false, timer = null, writing = null, lastSaved = '';
  const legacyKeys = [...Object.values(legacy), ...discard];
  if (project) {
    const response = await fetch('/api/files/read?project=' + encodeURIComponent(project) + '&path=' + encodeURIComponent(filename));
    if (response.ok) {
      try {
        const saved = JSON.parse((await response.json()).content);
        if (saved.format === 'tmg-tool-session' && saved.version === 1 && saved.data && typeof saved.data === 'object' && !Array.isArray(saved.data)) data = saved.data;
      } catch { /* A malformed draft must not prevent opening the tool. */ }
    }
    // Move existing browser drafts once, after the project copy is written.
    for (const [key, browserKey] of Object.entries(legacy)) {
      try {
        const raw = window.TmgJsonState.getItem(browserKey);
        if (raw !== null) {
          const value = JSON.parse(raw);
          if (data[key] === undefined) data[key] = value;
          else if (JSON.stringify(data[key]) !== JSON.stringify(value)) {
            // Keep both copies if a project draft already exists.
            data.legacyBrowserDraft = { ...data.legacyBrowserDraft, [key]: value };
          }
          dirty = true;
        }
      } catch { /* Invalid legacy data is not loaded. */ }
    }
  }
  const serialize = () => JSON.stringify({ format: 'tmg-tool-session', version: 1, data });
  if (!dirty) lastSaved = serialize();
  function report(error) {
    window.dispatchEvent(new CustomEvent('tmg-project-save-error', { detail: error.message || String(error) }));
  }
  async function flush() {
    clearTimeout(timer); timer = null;
    if (!project) return true;
    if (writing) { await writing; return dirty ? flush() : true; }
    if (!dirty) return true;
    const snapshot = serialize();
    if (snapshot === lastSaved) { dirty = false; return true; }
    const body = JSON.stringify({ project, path: filename, content: snapshot });
    writing = (async () => {
      const response = await fetch('/api/files/write', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        keepalive: new TextEncoder().encode(body).length < 60000,
      });
      const result = await response.json();
      if (!response.ok || result.error) throw Error(result.error || 'Could not save tool draft.');
      lastSaved = snapshot;
      dirty = serialize() !== snapshot;
      for (const key of legacyKeys) window.TmgJsonState.removeItem(key);
      await window.TmgJsonState.flush();
    })();
    try { await writing; } catch (error) { dirty = true; report(error); throw error; }
    finally { writing = null; }
    return dirty ? flush() : true;
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(() => { flush().catch(() => {}); }, 300); }
  const store = {
    project,
    get(key, fallback = null) { return data[key] ?? fallback; },
    set(key, value) { data[key] = structuredClone(value); dirty = true; schedule(); },
    flush,
  };
  window.tmgFlushProjectState = flush;
  window.addEventListener('beforeunload', () => { flush().catch(() => {}); });
  window.addEventListener('pagehide', () => { flush().catch(() => {}); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush().catch(() => {}); });
  setInterval(() => { if (dirty) flush().catch(() => {}); }, 4000);
  if (dirty) schedule();
  return store;
}

export function saveToolFile(options, onMissingProject) {
  if (!window.TmgSaveDialog?.projectPath()) { onMissingProject?.(); return; }
  window.TmgSaveDialog.open({ folder: '.tmg-studio', ...options });
}
