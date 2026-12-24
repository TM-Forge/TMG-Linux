// Owner: Time And Time Studio
// Date: 2026-09-29 09:52 +0700

import { TileMap } from './TileMap.js';

/**
 * TileMapProject.js
 * Manages the collection of Maps: create, rename, duplicate, delete, switch.
 * Also persists the *editor* project state (not the exported map.tsl) so a
 * reload keeps all maps + matrices. The app persists this state in the
 * open project; maps refer to the separate TileSetLibrary by name.
 */
export class TileMapProject {
  constructor({ state = null, onSave = () => {} } = {}) {
    this.maps = [];
    this.currentIndex = -1;
    this.listeners = new Set();
    this.onSave = onSave;
    this.load(state);
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(event) {
    for (const fn of this.listeners) fn(event, this);
  }

  get current() {
    return this.maps[this.currentIndex] || null;
  }

  nameExists(name, excludeIndex = -1) {
    return this.maps.some((m, i) => m.name === name && i !== excludeIndex);
  }

  uniqueName(base) {
    let name = base;
    let i = 1;
    while (this.nameExists(name)) {
      name = `${base}_${i++}`;
    }
    return name;
  }

  newMap({ name = 'map', columns = 20, rows = 15, tileWidth = 32, tileHeight = 32, tilesetName = null } = {}) {
    const finalName = this.uniqueName(name);
    const map = new TileMap({ name: finalName, columns, rows, tileWidth, tileHeight, tilesetName });
    this.maps.push(map);
    this.currentIndex = this.maps.length - 1;
    this.save();
    this.emit('created');
    return map;
  }

  renameMap(index, newName) {
    if (!this.maps[index]) return false;
    if (this.nameExists(newName, index)) return false;
    this.maps[index].name = newName;
    this.save();
    this.emit('renamed');
    return true;
  }

  duplicateMap(index) {
    const src = this.maps[index];
    if (!src) return null;
    const copy = src.clone(this.uniqueName(src.name + '_copy'));
    this.maps.splice(index + 1, 0, copy);
    this.currentIndex = index + 1;
    this.save();
    this.emit('duplicated');
    return copy;
  }

  deleteMap(index) {
    if (!this.maps[index]) return false;
    this.maps.splice(index, 1);
    if (this.currentIndex >= this.maps.length) {
      this.currentIndex = this.maps.length - 1;
    }
    this.save();
    this.emit('deleted');
    return true;
  }

  switchMap(index) {
    if (!this.maps[index]) return false;
    this.currentIndex = index;
    this.save();
    this.emit('switched');
    return true;
  }

  getMaps() {
    return this.maps.map((m) => ({ name: m.name, matrix: m.matrix }));
  }

  save() {
    try {
      const data = this.maps.map((m) => m.toJSON());
      this.onSave({ version: 2, maps: data, currentIndex: this.currentIndex });
    } catch (err) {
      console.error('Failed to save project:', err);
    }
  }

  load(data) {
    try {
      if (!data || !Array.isArray(data.maps)) return;
      this.maps = (data.maps || []).map(m => {
        if (!data.version) m.matrix = m.matrix.map(row => row.map(id => id > 0 ? id + 1 : 0));
        return TileMap.fromJSON(m);
      });
      this.currentIndex = typeof data.currentIndex === 'number' ? data.currentIndex : (this.maps.length ? 0 : -1);
    } catch (err) {
      console.error('Failed to load project:', err);
      this.maps = [];
      this.currentIndex = -1;
    }
  }
}
