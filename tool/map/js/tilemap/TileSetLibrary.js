// Owner: Time And Time Studio
export class TileSetLibrary {
  constructor({ state = [], onSave = () => {} } = {}) { this.onSave = onSave; this.tilesets = Array.isArray(state) ? state : []; }
  save() { try { this.onSave(this.tilesets); return true; } catch { return false; } }
  list() { return this.tilesets; }
  get(name) { return this.tilesets.find(t => t.name === name) || null; }
  nameExists(name) { return !!this.get(name); }
  async addImage(image, { name, tileWidth, tileHeight }) {
    name = String(name || '').trim();
    if (!name || this.nameExists(name)) return { ok: false, error: 'Choose a unique tileset name.' };
    const bitmap = new Image(); bitmap.src = image;
    try { await bitmap.decode(); } catch { return { ok: false, error: 'Could not decode this image.' }; }
    if (![tileWidth, tileHeight].every(n => Number.isInteger(n) && n > 0) || tileWidth > bitmap.width || tileHeight > bitmap.height) return { ok: false, error: 'Tile dimensions must fit inside the image.' };
    const tileset = { name, image, tileWidth, tileHeight };
    this.tilesets.push(tileset);
    if (!this.save()) { this.tilesets.pop(); return { ok: false, error: 'The tileset library is full. Export the image and remove unused tilesets before trying again.' }; }
    return { ok: true, tileset };
  }
  async addFromFile(file, options) {
    try {
      const image = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
      return this.addImage(image, options);
    } catch { return { ok: false, error: 'Could not read the image.' }; }
  }
  remove(name) { const index = this.tilesets.findIndex(t => t.name === name); if (index < 0) return false; const [old] = this.tilesets.splice(index, 1); if (!this.save()) { this.tilesets.splice(index, 0, old); return false; } return true; }
}
