// Owner: Time And Time Studio
// Date: 2026-09-29 09:52 +0700

/**
 * UI.js
 * Minimal custom UI primitives so the editor never falls back to native
 * browser chrome (alert / confirm / prompt / <select>).
 */

function escape(value) { return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])); }
function buildOverlay() {
  const overlay = document.createElement('div');
  overlay.className = 'tm-modal-overlay';
  const box = document.createElement('div');
  box.className = 'tm-modal';
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  return { overlay, box };
}

function closeOverlay(overlay) {
  overlay.remove();
}

export const UI = {
  /** Custom replacement for window.alert */
  alert(message, title = 'Notice') {
    return new Promise((resolve) => {
      const { overlay, box } = buildOverlay();
      box.innerHTML = `
        <div class="tm-modal-title">${escape(title)}</div>
        <div class="tm-modal-body">${escape(message)}</div>
        <div class="tm-modal-actions">
          <button class="tm-btn tm-btn-primary" data-act="ok">OK</button>
        </div>`;
      box.querySelector('[data-act="ok"]').onclick = () => { closeOverlay(overlay); resolve(); };
      box.querySelector('[data-act="ok"]').focus();
    });
  },

  /** Custom replacement for window.confirm */
  confirm(message, title = 'Confirm') {
    return new Promise((resolve) => {
      const { overlay, box } = buildOverlay();
      box.innerHTML = `
        <div class="tm-modal-title">${escape(title)}</div>
        <div class="tm-modal-body">${escape(message)}</div>
        <div class="tm-modal-actions">
          <button class="tm-btn" data-act="cancel">Cancel</button>
          <button class="tm-btn tm-btn-primary" data-act="ok">Confirm</button>
        </div>`;
      box.querySelector('[data-act="cancel"]').onclick = () => { closeOverlay(overlay); resolve(false); };
      box.querySelector('[data-act="ok"]').onclick = () => { closeOverlay(overlay); resolve(true); };
    });
  },

  /** Custom replacement for window.prompt. fields: [{id,label,value,type}] */
  form(fields, title = 'Enter details') {
    return new Promise((resolve) => {
      const { overlay, box } = buildOverlay();
      const fieldsHtml = fields.map((f) => `
        <div class="tm-field">
          <label>${escape(f.label)}</label>
          <input type="${f.type || 'text'}" data-id="${f.id}" value="${escape(f.value)}" ${f.min !== undefined ? `min="${f.min}"` : ''} />
        </div>`).join('');
      box.innerHTML = `
        <div class="tm-modal-title">${escape(title)}</div>
        <div class="tm-modal-body">${fieldsHtml}</div>
        <div class="tm-modal-actions">
          <button class="tm-btn" data-act="cancel">Cancel</button>
          <button class="tm-btn tm-btn-primary" data-act="ok">OK</button>
        </div>`;
      const inputs = box.querySelectorAll('input');
      inputs[0]?.focus();
      inputs[0]?.select();

      const submit = () => {
        const result = {};
        inputs.forEach((inp) => {
          result[inp.dataset.id] = inp.type === 'number' ? parseInt(inp.value, 10) : inp.value.trim();
        });
        closeOverlay(overlay);
        resolve(result);
      };

      box.querySelector('[data-act="cancel"]').onclick = () => { closeOverlay(overlay); resolve(null); };
      box.querySelector('[data-act="ok"]').onclick = submit;
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') submit();
        if (e.key === 'Escape') { closeOverlay(overlay); resolve(null); }
      });
    });
  },
};

/**
 * Custom dropdown to replace native <select>.
 * options: [{value, label}]
 */
export class Dropdown {
  constructor(container, { onChange, placeholder = '(none)' } = {}) {
    this.container = container;
    this.onChange = onChange || (() => {});
    this.options = [];
    this.value = '';
    this.placeholder = placeholder;
    this.open = false;

    this.container.classList.add('tm-dropdown');
    this.root = document.createElement('div');
    this.container.appendChild(this.root);
    this._render();

    window.addEventListener('resize', () => { if (this.open) this._setOpen(false); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && this.open) this._setOpen(false);
    });
    document.addEventListener('scroll', e => {
      const list = this.root.querySelector('.tm-dropdown-list');
      if (this.open && list && !list.contains(e.target)) this._setOpen(false);
    }, true);
    document.addEventListener('click', (e) => {
      if (!this.container.contains(e.target)) this._setOpen(false);
    });
  }

  setOptions(options) {
    this.options = options;
    if (!options.some((o) => o.value === this.value)) {
      this.value = options.length ? options[0].value : '';
    }
    this._render();
  }

  setValue(value, silent = false) {
    this.value = value;
    this._render();
    if (!silent) this.onChange(value);
  }

  getValue() {
    return this.value;
  }

  _setOpen(open) {
    this.open = open;
    this._render();
  }

  _render() {
    const current = this.options.find((o) => o.value === this.value);
    this.root.innerHTML = '';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'tm-dropdown-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', String(this.open));
    trigger.textContent = current ? current.label : this.placeholder;
    trigger.onclick = event => {
      event.stopPropagation();
      this._setOpen(!this.open);
    };
    this.root.appendChild(trigger);

    if (this.open) {
      const list = document.createElement('div');
      list.className = 'tm-dropdown-list';
      list.setAttribute('role', 'listbox');
      if (this.options.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'tm-dropdown-item disabled';
        empty.textContent = this.placeholder;
        list.appendChild(empty);
      }
      this.options.forEach((opt) => {
        const item = document.createElement('div');
        item.className = 'tm-dropdown-item' + (opt.value === this.value ? ' selected' : '');
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(opt.value === this.value));
        item.textContent = opt.label;
        item.onclick = () => {
          this._setOpen(false);
          this.setValue(opt.value);
        };
        list.appendChild(item);
      });
      this.root.appendChild(list);
      // Fixed popups escape the horizontally scrolling topbar, like Pixel.
      const rect = trigger.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom - 6;
      const above = rect.top - 6;
      const height = Math.min(220, Math.max(0, below, above));
      const width = Math.min(window.innerWidth - 12, Math.max(160, rect.width));
      list.style.width = width + 'px';
      list.style.left = Math.max(6, Math.min(rect.left, window.innerWidth - width - 6)) + 'px';
      list.style.maxHeight = height + 'px';
      list.style.top = (below >= Math.min(220, above) ? rect.bottom : Math.max(6, rect.top - Math.min(list.scrollHeight, height))) + 'px';
    }
  }
}
