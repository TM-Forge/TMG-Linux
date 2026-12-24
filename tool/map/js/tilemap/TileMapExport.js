// Owner: Time And Time Studio
// Date: 2026-09-29 09:52 +0700

/**
 * TileMapExport.js
 * Exports all maps in a project to a single map.tsl file.
 *
 * Export rule: ONLY `set <name> = <matrix>`. No columns/rows, no tile
 * size, no tileset, no metadata, no editor settings.
 */
export class TileMapExport {
  static formatMatrix(matrix, indent = '    ') {
    const rows = matrix.map((row) => `${indent}[${row.join(', ')}]`);
    return `[\n${rows.join(',\n')}\n]`;
  }

  static exportSet(name, matrix) {
    return `set ${name} = ${TileMapExport.formatMatrix(matrix)}`;
  }

  /**
   * @param {Array<{name: string, matrix: number[][]}>} maps
   * @returns {string} contents of map.tsl
   */
  static exportProject(maps) {
    return maps.map((m) => TileMapExport.exportSet(m.name, m.matrix)).join('\n\n') + '\n';
  }

  /** Trigger a browser download of map.tsl */
  static download(maps, filename = 'map.tsl') {
    const content = TileMapExport.exportProject(maps);
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
}
