import { openProjectState, saveToolFile } from '../shared/project-state.js';
import { TileMapProject } from './js/tilemap/TileMapProject.js';
import { TileSetLibrary } from './js/tilemap/TileSetLibrary.js';
import { TilePalette } from './js/tilemap/TilePalette.js';
import { TileMapCanvas } from './js/tilemap/TileMapCanvas.js';
import { TileMapExport } from './js/tilemap/TileMapExport.js';
import { UI, Dropdown } from './js/tilemap/UI.js';
import { bindMenus } from '../shared/menus.js';
bindMenus();

const projectState = await openProjectState('.tilemap-session.json', { legacy: { project: 'tilemap_project', tilesets: 'tilemap_tilesets' }, discard: ['tilemap_pending_tileset'] });
const project = new TileMapProject({ state: projectState.get('project'), onSave: value => projectState.set('project', value) });
const library = new TileSetLibrary({ state: projectState.get('tilesets', []), onSave: value => projectState.set('tilesets', value) });
window.addEventListener('tmg-project-save-error', event => { document.getElementById('tilesetError').textContent = 'Draft save failed: ' + event.detail; });
const saveFile = options => saveToolFile(options, () => UI.alert('Open a project in TMG first.', 'Save'));

const canvas = document.getElementById('mapCanvas');
const paletteContainer = document.getElementById('paletteContainer');
const tilesetError = document.getElementById('tilesetError');

const palette = new TilePalette(paletteContainer, { onSelect: id => { document.getElementById('selectedTile').textContent = 'Tile ' + id; }, onLoad: () => { if (!palette.tileset) document.getElementById('selectedTile').textContent = 'No tile selected'; mapCanvas.render(); } });

const mapCanvas = new TileMapCanvas(canvas, {
  palette,
  getMap: () => project.current,
  onChange: () => project.save(),
});

const mapDropdown = new Dropdown(document.getElementById('mapDropdown'), {
  placeholder: '(no maps)',
  onChange: (value) => {
    project.switchMap(parseInt(value, 10));
    refreshAll();
  },
});

const tilesetDropdown = new Dropdown(document.getElementById('tilesetDropdown'), {
  placeholder: '(none)',
  onChange: (value) => {
    const m = project.current;
    if (!m) return;
    m.tilesetName = value || null;
    project.save();
    refreshTilesetForCurrentMap();
  },
});

// ---------- Refresh helpers ----------

function refreshMapDropdown() {
  document.getElementById('mapInfo').textContent = project.current ? project.current.columns + ' × ' + project.current.rows + ' cells' : 'No map';
  mapDropdown.setOptions(project.maps.map((m, i) => ({ value: String(i), label: m.name })));
  mapDropdown.setValue(String(project.currentIndex), true);
}

function refreshSettingsFields() {
  const m = project.current;
  const disabled = !m;
  ['fieldName', 'fieldColumns', 'fieldRows', 'fieldTileWidth', 'fieldTileHeight'].forEach((id) => {
    document.getElementById(id).disabled = disabled;
  });
  if (!m) return;
  document.getElementById('fieldName').value = m.name;
  document.getElementById('fieldColumns').value = m.columns;
  document.getElementById('fieldRows').value = m.rows;
  document.getElementById('fieldTileWidth').value = m.tileWidth;
  document.getElementById('fieldTileHeight').value = m.tileHeight;
}

function refreshTilesetForCurrentMap() {
  const m = project.current;
  if (!m) {
    palette.setTileset(null);
    tilesetDropdown.setValue('', true);
    mapCanvas.resizeToMap();
    return;
  }
  tilesetDropdown.setValue(m.tilesetName || '', true);
  const ts = m.tilesetName ? library.get(m.tilesetName) : null;
  palette.setTileset(ts);
  mapCanvas.resizeToMap();
}

function refreshTilesetDropdown() {
  tilesetDropdown.setOptions(library.list().map((t) => ({ value: t.name, label: `${t.name} (${t.tileWidth}x${t.tileHeight})` })));
}

function refreshAll() {
  refreshMapDropdown();
  refreshSettingsFields();
  refreshTilesetForCurrentMap();
}

// ---------- Top bar ----------

document.getElementById('btnNewMap').onclick = async () => {
  const result = await UI.form([
    { id: 'name', label: 'Map name', value: 'map' },
    { id: 'columns', label: 'Columns', value: 20, type: 'number', min: 1 },
    { id: 'rows', label: 'Rows', value: 15, type: 'number', min: 1 },
    { id: 'tileWidth', label: 'Tile width (px)', value: 32, type: 'number', min: 1 },
    { id: 'tileHeight', label: 'Tile height (px)', value: 32, type: 'number', min: 1 },
  ], 'New Map');
  if (!result || !result.name) return;
  if (!validDimensions(result)) return UI.alert('Use 1–1024 rows/columns and 1–512 px tiles.', 'Invalid size');
  project.newMap(result);
  refreshAll();
};

document.getElementById('btnRenameMap').onclick = async () => {
  if (!project.current) return;
  const result = await UI.form([{ id: 'name', label: 'New name', value: project.current.name }], 'Rename Map');
  if (!result || !result.name) return;
  const ok = project.renameMap(project.currentIndex, result.name);
  if (!ok) await UI.alert('A map with that name already exists.', 'Rename failed');
  refreshAll();
};

document.getElementById('btnDuplicateMap').onclick = () => {
  if (!project.current) return;
  project.duplicateMap(project.currentIndex);
  refreshAll();
};

document.getElementById('btnDeleteMap').onclick = async () => {
  if (!project.current) return;
  const ok = await UI.confirm(`Delete map "${project.current.name}"? This cannot be undone.`, 'Delete Map');
  if (!ok) return;
  project.deleteMap(project.currentIndex);
  refreshAll();
};

document.getElementById('btnExport').onclick = async () => {
  if (project.maps.length === 0) {
    await UI.alert('No maps to export.', 'Export');
    return;
  }
  // The save dialog names the file and picks a folder inside the open
  // project, then the .tsl is written straight into the project. There is
  // no download fallback: the tool only runs inside an open project.
  const content = TileMapExport.exportProject(project.getMaps());
  if (window.TmgSaveDialog && window.TmgSaveDialog.projectPath()) {
    saveFile({ title: 'Export map', filename: 'map.tsl', text: content });
  } else {
    await UI.alert('No TMG project open — open a project in TMG first.', 'Export map');
  }
};

// ---------- Map settings ----------

document.getElementById('btnApplySettings').onclick = () => {
  const m = project.current;
  if (!m) return;
  const name = document.getElementById('fieldName').value.trim();
  const columns = parseInt(document.getElementById('fieldColumns').value, 10);
  const rows = parseInt(document.getElementById('fieldRows').value, 10);
  const tileWidth = parseInt(document.getElementById('fieldTileWidth').value, 10);
  const tileHeight = parseInt(document.getElementById('fieldTileHeight').value, 10);

  if (!validDimensions({ columns, rows, tileWidth, tileHeight })) return UI.alert('Use 1–1024 rows/columns and 1–512 px tiles.', 'Invalid size');
  if (name && name !== m.name && !project.renameMap(project.currentIndex, name)) return UI.alert('A map with that name already exists.');
  mapCanvas.resetHistory();
  if (columns > 0 && rows > 0 && (columns !== m.columns || rows !== m.rows)) {
    m.resize(columns, rows);
  }
  if (tileWidth > 0) m.tileWidth = tileWidth;
  if (tileHeight > 0) m.tileHeight = tileHeight;

  project.save();
  refreshAll();
};

// ---------- Tileset ----------

document.getElementById('btnAddTileset').onclick = async () => {
  const file = await window.TmgOpenDialog.open({ title: 'Import tileset image' });
  if (!file) return;
  const result = await UI.form([
    { id: 'name', label: 'Tileset name', value: file.name.replace(/\.[^.]+$/, '') },
    { id: 'tileWidth', label: 'Tile width (px)', value: 32, type: 'number', min: 1 },
    { id: 'tileHeight', label: 'Tile height (px)', value: 32, type: 'number', min: 1 },
  ], 'Import Tileset');
  if (!result) return;
  const added = await library.addFromFile(file, result);
  tilesetError.textContent = added.ok ? '' : added.error;
  if (!added.ok) return;
  refreshTilesetDropdown(); tilesetDropdown.setValue(added.tileset.name);
};
document.getElementById('btnCreateTileset').onclick = () => {
  if (window.parent !== window && window.parent.showDocs) window.parent.showDocs('tool-tileset');
  else location.href = '/tool/tileset/index.html' + location.search;
};
document.getElementById('btnRemoveTileset').onclick = async () => {
  const name = tilesetDropdown.getValue();
  if (!name) return;
  const ok = await UI.confirm(`Remove tileset "${name}" from the library?`, 'Remove Tileset');
  if (!ok) return;
  if (!library.remove(name)) return UI.alert('Could not save the tileset library.');
  project.maps.forEach(map => { if (map.tilesetName === name) map.tilesetName = null; });
  project.save();
  refreshTilesetDropdown();
  refreshTilesetForCurrentMap();
};

// ---------- Toolbar ----------

const toolButtons = {
  draw: document.getElementById('toolDraw'),
  erase: document.getElementById('toolErase'),
  fill: document.getElementById('toolFill'),
  select: document.getElementById('toolSelect'),
  pan: document.getElementById('toolPan'),
};
Object.entries(toolButtons).forEach(([tool, btn]) => {
  btn.onclick = () => {
    mapCanvas.setTool(tool);
    Object.values(toolButtons).forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  };
});

document.getElementById('btnUndo').onclick = () => mapCanvas.undo();
document.getElementById('btnRedo').onclick = () => mapCanvas.redo();

const btnGrid = document.getElementById('btnGrid');
btnGrid.onclick = () => {
  mapCanvas.toggleGrid();
  btnGrid.classList.toggle('active', mapCanvas.showGrid);
};

document.getElementById('btnZoomIn').onclick = () => mapCanvas.zoomIn();
document.getElementById('btnZoomOut').onclick = () => mapCanvas.zoomOut();

// ---------- Init ----------

refreshTilesetDropdown();
if (project.maps.length === 0) {
  project.newMap({ name: 'grassland', columns: 20, rows: 15 });
}
refreshAll();

function validDimensions(m) {
  return [m.columns,m.rows].every(n => Number.isInteger(n) && n >= 1 && n <= 1024) && [m.tileWidth,m.tileHeight].every(n => Number.isInteger(n) && n >= 1 && n <= 512);
}
document.getElementById('btnFit').onclick = () => mapCanvas.fitToView();
canvas.addEventListener('viewchange', event => { document.getElementById('zoomValue').textContent = Math.round(event.detail.zoom * 100) + '%'; });
canvas.addEventListener('cellchange', event => { document.getElementById('cursorInfo').textContent = event.detail.col + ', ' + event.detail.row; });
document.getElementById('btnSaveMap').onclick = () => {
  if (!project.current) return;
  saveFile({ title: 'Save tile maps', filename: project.current.name + '.tilemap.json', text: JSON.stringify({ format: 'tmg-tilemap', version: 2, maps: project.maps.map(map => map.toJSON()), tilesets: library.list().filter(ts => project.maps.some(map => map.tilesetName === ts.name)) }, null, 2) });
};
document.getElementById('btnOpenMap').onclick = async () => {
  const file = await window.TmgOpenDialog.open({ title: 'Open tile maps', extensions: ['.tilemap.json'] });
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.format !== 'tmg-tilemap' || !Array.isArray(data.maps) || !data.maps.length) throw Error('Not a TMG tile map file.');
    if (data.maps.some(m => !validDimensions(m) || typeof m.name !== 'string' || !Array.isArray(m.matrix) || m.matrix.length !== m.rows || m.matrix.some(row => !Array.isArray(row) || row.length !== m.columns || row.some(id => !Number.isInteger(id) || id < 0)))) throw Error('Invalid map dimensions or tile data.');
    if (data.tilesets !== undefined && !Array.isArray(data.tilesets)) throw Error('Invalid tileset library.');
    const oldLibrary = library.tilesets.slice();
    for (const ts of data.tilesets || []) {
      const image = new Image(); image.src = ts.image;
      await image.decode();
      if (typeof ts.name !== 'string' || !ts.image.startsWith('data:image/') || ![ts.tileWidth,ts.tileHeight].every(n => Number.isInteger(n) && n > 0) || ts.tileWidth > image.width || ts.tileHeight > image.height) throw Error('Invalid tileset image or tile size.');
    }
    for (const ts of data.tilesets || []) library.tilesets = library.tilesets.filter(old => old.name !== ts.name).concat(ts);
    if (!library.save()) { library.tilesets = oldLibrary; throw Error('The tileset library is full. Remove unused tilesets first.'); }
    refreshTilesetDropdown();
    const { TileMap } = await import('./js/tilemap/TileMap.js');
    project.maps = data.maps.map(m => TileMap.fromJSON(m)); project.currentIndex = 0; project.save(); mapCanvas.resetHistory(); refreshAll();
  } catch (error) { await UI.alert(error.message, 'Open failed'); }
};
window.addEventListener('keydown', e => {
  if (e.target.closest('input,textarea') || document.querySelector('.tm-modal-overlay,[role="dialog"]')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); document.getElementById('btnSaveMap').click(); }
  if (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'f') mapCanvas.fitToView();
});


project.save();
library.save();
