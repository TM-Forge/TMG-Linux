// Owner: Time And Time Studio
// App-owned file browser, limited to the server-selected project.
(function () {
  'use strict';
  const imageExtensions = ['.png'];
  async function json(url, body) {
    const response = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || 'Could not read folder');
    return data;
  }
  async function open(options = {}) {
    if (document.getElementById('tmg-open-overlay')) return null;
    if (!document.getElementById('tmg-open-style')) {
      const style = document.createElement('style'); style.id = 'tmg-open-style';
      style.textContent = `#tmg-open-overlay{position:fixed;inset:0;z-index:10000;background:#1e1e1e;display:grid;place-items:center;padding:16px;color:#d4d4d4;font:12px Kanit,sans-serif}#tmg-open-overlay *{box-sizing:border-box}#tmg-open-overlay .open-box{width:min(780px,100%);height:min(580px,100%);display:flex;flex-direction:column;border:1px solid #3c3c3c;background:#252526;min-height:0}#tmg-open-overlay header,#tmg-open-overlay footer,#tmg-open-overlay .open-nav{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #3c3c3c;flex-shrink:0}#tmg-open-overlay header strong{flex:1;font-weight:normal}#tmg-open-overlay footer{justify-content:flex-end;border-top:1px solid #3c3c3c;border-bottom:0}#tmg-open-overlay button{font:inherit;color:inherit;background:#333;border:1px solid #3c3c3c;padding:6px 10px;cursor:pointer;height:auto}#tmg-open-overlay button:hover{background:#37373d;color:#ff8c00}#tmg-open-overlay button:disabled{opacity:.35;cursor:default}#tmg-open-overlay header button[data-act="close"]{position:relative;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;background:transparent;border-color:transparent;font-size:0;line-height:0}#tmg-open-overlay header button[data-act="close"]::before,#tmg-open-overlay header button[data-act="close"]::after{content:"";position:absolute;top:50%;left:50%;width:13px;height:2px;background:currentColor;transform:translate(-50%,-50%) rotate(45deg);pointer-events:none}#tmg-open-overlay header button[data-act="close"]::after{transform:translate(-50%,-50%) rotate(-45deg)}#tmg-open-overlay header button[data-act="close"]:hover{background:#37373d;border-color:#3c3c3c;color:#ff8c00}#tmg-open-overlay input{font:inherit;color:#d4d4d4;background:#3c3c3c;border:1px solid #3c3c3c;min-width:0;padding:7px;user-select:text}#tmg-open-overlay .open-path{flex:1}#tmg-open-overlay .open-main{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) minmax(120px,35%)}#tmg-open-overlay .open-list{overflow:auto;padding:6px}#tmg-open-overlay .open-entry{display:block;width:100%;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:0;background:transparent}#tmg-open-overlay .open-entry.selected{background:#37373d;color:#ff8c00}#tmg-open-overlay .open-preview{border-left:1px solid #3c3c3c;display:flex;flex-direction:column;gap:12px;align-items:center;justify-content:center;padding:12px;overflow:hidden;color:#969696;word-break:break-word}#tmg-open-overlay img{max-width:100%;max-height:240px;object-fit:contain;image-rendering:pixelated}#tmg-open-overlay .open-status{padding:8px 12px;color:#969696;min-height:30px}#tmg-open-overlay .open-status.error{color:#f44747}#tmg-open-overlay .open-search-row{display:grid;gap:8px;padding:12px 16px 16px;border-bottom:1px solid #3c3c3c;flex-shrink:0}#tmg-open-overlay .open-search-row label{color:#969696}#tmg-open-overlay .open-search{width:100%;padding:9px 10px}@media(max-width:460px){#tmg-open-overlay .open-main{grid-template-columns:1fr}#tmg-open-overlay .open-preview{display:none}#tmg-open-overlay .open-nav{flex-wrap:wrap}}`;
      document.head.appendChild(style);
    }
    const overlay = document.createElement('div'); overlay.id = 'tmg-open-overlay';
    overlay.innerHTML = `<section class="open-box" role="dialog" aria-modal="true" aria-label="Open file"><header><strong></strong><button data-act="close" aria-label="Close">×</button></header><div class="open-nav"><button data-act="project">Project</button><button data-act="up">Up</button><input class="open-path" aria-label="Folder inside project" spellcheck="false"><button data-act="go">Go</button></div><div class="open-search-row"><label for="open-file-search">Search</label><input id="open-file-search" class="open-search" aria-label="Search files" autocomplete="off" spellcheck="false"></div><div class="open-main"><div class="open-list"></div><div class="open-preview">Select a file to preview</div></div><div class="open-status" role="status"></div><footer><button data-act="cancel">Cancel</button><button data-act="open" disabled>Open</button></footer></section>`;
    document.body.appendChild(overlay);
    overlay.querySelector('strong').textContent = options.title || 'Open image';
    const pathInput = overlay.querySelector('.open-path'), list = overlay.querySelector('.open-list');
    const status = overlay.querySelector('.open-status'), preview = overlay.querySelector('.open-preview');
    const openButton = overlay.querySelector('[data-act="open"]');
    const extensions = options.extensions || imageExtensions;
    let folder = '', parent = null, entries = [], selected = [], request = 0;
    let project = '';
    pathInput.disabled = true; openButton.disabled = true;
    const previousFocus = document.activeElement;
    return new Promise(resolve => {
      function close(value = null) {
        request++; overlay.remove(); document.removeEventListener('keydown', keydown, true);
        previousFocus?.focus(); resolve(value);
      }
      function keydown(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
      }
      document.addEventListener('keydown', keydown, true);
      function error(message) { status.textContent = message; status.classList.add('error'); }
      function render() {
        const filter = overlay.querySelector('.open-search').value.toLowerCase();
        list.replaceChildren();
        entries.filter(e => e.name.toLowerCase().includes(filter)).forEach(entry => {
          const button = document.createElement('button'); button.className = 'open-entry';
          button.textContent = (entry.type === 'folder' ? '▸  ' : '   ') + entry.name;
          button.title = entry.name;
          if (selected.includes(entry)) button.classList.add('selected');
          button.onclick = async e => {
            if (entry.type === 'folder') return load(entry.path);
            selected = options.multiple && (e.ctrlKey || e.metaKey) ? (selected.includes(entry) ? selected.filter(x => x !== entry) : [...selected, entry]) : [entry];
            openButton.disabled = !selected.length;
            preview.replaceChildren();
            if (imageExtensions.some(ext => entry.name.toLowerCase().endsWith(ext))) {
              const image = new Image(); image.src = rawURL(entry); preview.appendChild(image);
            }
            const label = document.createElement('span'); label.textContent = selected.length > 1 ? selected.length + ' files selected' : entry.name; preview.appendChild(label);
            render();
          };
          if (entry.type !== 'folder') button.ondblclick = () => accept([entry]);
          list.appendChild(button);
        });
      }
      function rawURL(entry) { return '/api/files/raw?project=' + encodeURIComponent(project) + '&path=' + encodeURIComponent(entry.path); }
      async function accept(items = selected) {
        if (!items.length) return;
        openButton.disabled = true;
        try {
          const files = await Promise.all(items.map(async entry => {
            const response = await fetch(rawURL(entry));
            if (!response.ok) throw new Error('Could not read ' + entry.name);
            return new File([await response.blob()], entry.name, { type: response.headers.get('Content-Type') || '' });
          }));
          close(options.multiple ? files : files[0]);
        } catch (err) { error(err.message); openButton.disabled = false; }
      }
      async function load(path) {
        const token = ++request; status.textContent = 'Loading…'; status.classList.remove('error');
        try {
          if (!project) throw new Error('Open a project in TMG first.');
          const requested = String(path || '').replace(/\\/g, '/');
          if (requested.startsWith('/') || /^[a-z]:/i.test(requested) || requested.split('/').includes('..')) throw new Error('Choose a folder inside the open project.');
          const relative = requested.split('/').filter(part => part && part !== '.').join('/');
          const data = await json('/api/files/list?project=' + encodeURIComponent(project) + '&path=' + encodeURIComponent(relative) + '&hidden=1');
          if (token !== request) return;
          folder = relative; parent = folder ? folder.split('/').slice(0, -1).join('/') : null; pathInput.value = folder;
          selected = []; openButton.disabled = true; preview.textContent = 'Select a file to preview';
          entries = data.entries.filter(e => !(e.type === 'folder' && !folder && ['TME', 'TSL', '.git'].includes(e.name))).filter(e => e.type === 'folder' || extensions.some(ext => e.name.toLowerCase().endsWith(ext))).sort((a, b) => (a.type === b.type ? 0 : a.type === 'folder' ? -1 : 1) || a.name.localeCompare(b.name));
          overlay.querySelector('[data-act="up"]').disabled = parent === null;
          status.textContent = options.multiple ? 'Ctrl-click to select several images' : 'Choose a file, then Open'; render();
        } catch (err) { if (token === request) error(err.message); }
      }
      overlay.querySelector('[data-act="close"]').onclick = () => close();
      overlay.querySelector('[data-act="cancel"]').onclick = () => close();
      openButton.onclick = () => accept();
      overlay.querySelector('[data-act="project"]').onclick = () => load('');
      overlay.querySelector('[data-act="up"]').onclick = () => parent !== null && load(parent);
      overlay.querySelector('[data-act="go"]').onclick = () => load(pathInput.value);
      pathInput.onkeydown = e => { if (e.key === 'Enter') load(pathInput.value); };
      overlay.querySelector('.open-search').oninput = render;
      (async () => {
        try {
          const current = await json('/api/project/current'); project = current.path || '';
          if (!overlay.isConnected) return;
          pathInput.disabled = !project;
          for (const action of ['project','go']) overlay.querySelector('[data-act="' + action + '"]').disabled = !project;
          if (!project) { overlay.querySelector('[data-act="up"]').disabled = true; return error('Open a project in TMG first.'); }
          await load(options.folder || ''); overlay.querySelector('.open-search').focus();
        } catch (err) { error(err.message); }
      })();
    });
  }
  window.TmgOpenDialog = { open };
})();
