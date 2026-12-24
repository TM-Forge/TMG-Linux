// Owner: Time And Time Studio
// Date: 2026-09-29 09:52 +0700

/**
 * TileMap.js
 * Data model for a single Tile Map.
 *
 * Paper Size (columns/rows) = grid cell count. Tile Size (px) is only
 * used for rendering/slicing tilesets and is NOT exported.
 */
export class TileMap {
  constructor({ name, columns, rows, tileWidth = 32, tileHeight = 32, tilesetName = null }) {
    this.name = name;
    this.columns = columns;
    this.rows = rows;
    this.tileWidth = tileWidth;
    this.tileHeight = tileHeight;
    this.tilesetName = tilesetName; // reference into TileSetLibrary, editor-only
    this.matrix = TileMap.createEmptyMatrix(columns, rows);
  }

  static createEmptyMatrix(columns, rows, fill = 0) {
    const matrix = [];
    for (let r = 0; r < rows; r++) {
      matrix.push(new Array(columns).fill(fill));
    }
    return matrix;
  }

  setTile(col, row, tileId) {
    if (row < 0 || row >= this.rows || col < 0 || col >= this.columns) return false;
    this.matrix[row][col] = tileId;
    return true;
  }

  getTile(col, row) {
    if (row < 0 || row >= this.rows || col < 0 || col >= this.columns) return null;
    return this.matrix[row][col];
  }

  clone(newName = this.name + '_copy') {
    const copy = new TileMap({
      name: newName,
      columns: this.columns,
      rows: this.rows,
      tileWidth: this.tileWidth,
      tileHeight: this.tileHeight,
      tilesetName: this.tilesetName,
    });
    copy.matrix = this.matrix.map((row) => row.slice());
    return copy;
  }

  // Resize while preserving existing tile data as much as possible
  resize(newColumns, newRows) {
    const newMatrix = TileMap.createEmptyMatrix(newColumns, newRows);
    const rMax = Math.min(newRows, this.rows);
    const cMax = Math.min(newColumns, this.columns);
    for (let r = 0; r < rMax; r++) {
      for (let c = 0; c < cMax; c++) {
        newMatrix[r][c] = this.matrix[r][c];
      }
    }
    this.matrix = newMatrix;
    this.columns = newColumns;
    this.rows = newRows;
  }

  toJSON() {
    return {
      name: this.name,
      columns: this.columns,
      rows: this.rows,
      tileWidth: this.tileWidth,
      tileHeight: this.tileHeight,
      tilesetName: this.tilesetName,
      matrix: this.matrix,
    };
  }

  static fromJSON(data) {
    const map = new TileMap({
      name: data.name,
      columns: data.columns,
      rows: data.rows,
      tileWidth: data.tileWidth,
      tileHeight: data.tileHeight,
      tilesetName: data.tilesetName,
    });
    map.matrix = data.matrix.map((row) => row.slice());
    return map;
  }
}
