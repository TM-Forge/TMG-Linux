// Owner: Time And Time Studio
// 0 is empty in maps; image tiles are numbered from 1.
export class TilePalette {
  constructor(container, { onSelect, onLoad } = {}) {
    this.container = container; this.onSelect = onSelect || (() => {}); this.onLoad = onLoad || (() => {});
    this.selectedTileId = 0; this.cols = this.rows = 0; this.tileset = null;
  }
  setTileset(tileset) {
    this.page = 0; this.tileset = tileset; this.selectedTileId = tileset ? 1 : 0; this.cols = this.rows = 0;
    this.image = new Image(); this.render();
    if (!tileset) { this.onLoad(); return; }
    const image = this.image;
    image.onload = () => {
      if (this.image !== image) return;
      this.cols = Math.floor(image.width / tileset.tileWidth); this.rows = Math.floor(image.height / tileset.tileHeight);
      this.render(); this.onLoad(); this.onSelect(this.selectedTileId);
    };
    image.onerror = () => { if (this.image === image) { this.container.textContent = 'Could not load tileset image'; this.onLoad(); } };
    image.src = tileset.image;
  }
  getSelectedTileId() { return this.selectedTileId; }
  render() {
    this.container.replaceChildren();
    if (!this.tileset || !this.cols) { const p = document.createElement('p'); p.className = 'palette-empty'; p.textContent = this.tileset ? 'Loading tiles…' : 'Import an image or create a Tile Set to start painting.'; this.container.appendChild(p); return; }
    const grid = document.createElement('div'); grid.className = 'tile-palette-grid';
    const total = this.cols * this.rows, start = (this.page || 0) * 256 + 1;
    if (total > 256) {
      const navigation = document.createElement('div'); navigation.className = 'tm-button-row';
      for (const [label, delta] of [['Previous', -1], ['Next', 1]]) {
        const button = document.createElement('button'); button.textContent = label;
        button.disabled = delta < 0 ? !this.page : start + 256 > total;
        button.onclick = () => { this.page += delta; this.render(); };
        navigation.appendChild(button);
      }
      this.container.appendChild(navigation);
    }
    for (let i = start; i <= Math.min(total, start + 255); i++) {
      const cell = document.createElement('canvas'); cell.width = this.tileset.tileWidth; cell.height = this.tileset.tileHeight;
      cell.className = 'tile-palette-cell' + (i === this.selectedTileId ? ' selected' : ''); cell.dataset.tileId = String(i); cell.title = 'Tile ' + i;
      cell.setAttribute('role', 'button'); cell.tabIndex = 0; cell.setAttribute('aria-label', cell.title);
      this.drawTile(cell.getContext('2d', { willReadFrequently: true }), i, 0, 0, cell.width, cell.height);
      const select = () => { this.selectedTileId = i; this.container.querySelector('.selected')?.classList.remove('selected'); cell.classList.add('selected'); this.onSelect(i); };
      cell.onclick = select; cell.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); } };
      grid.appendChild(cell);
    }
    this.container.appendChild(grid);
  }
  drawTile(ctx, id, x, y, w, h) {
    if (!this.cols || !this.rows || !Number.isInteger(id) || id < 1 || id > this.cols * this.rows) return;
    const index = id - 1, tw = this.tileset.tileWidth, th = this.tileset.tileHeight;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.image, index % this.cols * tw, Math.floor(index / this.cols) * th, tw, th, x, y, w, h);
  }
}
