// Owner: Time And Time Studio
(function () {
  'use strict';
  try { if (window.parent !== window && window.parent.TmgJsonState) { window.TmgJsonState = window.parent.TmgJsonState; return; } } catch {}
  const values = Object.create(null), pending = new Map();
  const revision = {app:-1,spotify:-1};
  let sequence=0,timer=null,writing=null,ready,lastError='';
  const group = key => key.startsWith('tmg-spotify-') || key === '_spharmony_device_id' ? 'spotify' : 'app';
  const keys = () => Object.keys(values).filter(key=>values[key]!==null);
  async function request(url, body) {
    const response=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),keepalive:new TextEncoder().encode(JSON.stringify(body)).length<60000}:{cache:'no-store'});
    const data=await response.json();
    if (!response.ok || data.error) throw Error(data.error || 'Could not save app JSON state.');
    return data;
  }
  function apply(data) {
    for (const namespace of ['app','spotify']) {
      if (data.revision[namespace] < revision[namespace]) continue;
      const all = new Set([...Object.keys(values),...Object.keys(data.values)]);
      for (const key of all) {
        if (group(key)!==namespace || pending.has(key)) continue;
        const oldValue=values[key]??null,newValue=data.values[key]??null;
        values[key]=newValue;
        if (oldValue!==newValue) window.dispatchEvent(new CustomEvent('tmg-json-state-change',{detail:{key,oldValue,newValue}}));
      }
      revision[namespace]=data.revision[namespace];
    }
  }
  function report(error) { if(lastError===error.message)return;lastError=error.message;window.dispatchEvent(new CustomEvent('tmg-json-state-error',{detail:error.message})); }
  async function flush() {
    clearTimeout(timer);timer=null;
    await ready;
    if (writing) { await writing; return pending.size ? flush() : true; }
    if (!pending.size) return true;
    const snapshot=new Map(pending),changes=Object.fromEntries([...snapshot].map(([key,item])=>[key,item.value]));
    writing=(async()=>{
      const saved=await request('/api/state',{changes});
      for (const [key,item] of snapshot) if (pending.get(key)?.sequence===item.sequence) pending.delete(key);
      apply(saved);lastError='';
    })();
    try { await writing; } catch(error) { report(error);throw error; } finally { writing=null; }
    return pending.size ? flush() : true;
  }
  function set(key,value) {
    key=String(key);values[key]=value;
    pending.set(key,{value,sequence:++sequence});
    clearTimeout(timer);timer=setTimeout(()=>{flush().catch(()=>{});},50);
  }
  const store={
    getItem(key) { return values[String(key)]??null; },
    setItem(key,value) { set(key,String(value)); },
    removeItem(key) { set(key,null); },
    key(index) { return keys()[index]??null; },
    get length() { return keys().length; },
    flush,
    async refresh() { await ready;apply(await request('/api/state')); },
  };
  window.TmgJsonState=store;
  ready=(async()=>{
    apply(await request('/api/state'));
    const migrated=await window.tmgMigrateLegacyState?.(request);
    if (migrated) apply(migrated);
    return store;
  })();
  store.ready=ready;
  ready.catch(report);
  setInterval(()=>{store.refresh().catch(()=>{});if(pending.size)flush().catch(()=>{});},1000);
  window.addEventListener('beforeunload',()=>{flush().catch(()=>{});});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flush().catch(()=>{});else store.refresh().catch(()=>{});});
})();
