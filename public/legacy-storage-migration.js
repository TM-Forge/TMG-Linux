// Owner: Time And Time Studio
// One-time import only. Running app state is stored in server JSON files.
(function () {
  window.tmgMigrateLegacyState = async function (request) {
    let previous;
    try { previous = window.localStorage; } catch { return null; }
    const changes = {};
    const owned = key => key && !key.startsWith('tmg-spotify-') && key !== '_spharmony_device_id' && (key.startsWith('tmg-') || key.startsWith('tilemap_'));
    try {
      for (let index=0;index<previous.length;index++) {
        const key=previous.key(index);
        if (owned(key)) changes[key]=previous.getItem(key);
      }
    } catch { return null; }
    if (!Object.keys(changes).length) return null;
    const saved = await request('/api/state',{changes,onlyMissing:true});
    for (const [key,value] of Object.entries(changes)) {
      try { if (previous.getItem(key) === value) previous.removeItem(key); } catch {}
    }
    return saved;
  };
})();
