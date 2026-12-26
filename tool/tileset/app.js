// Owner: Time And Time Studio
import { openProjectState, saveToolFile } from '../shared/project-state.js';
import { CanvasView } from '../shared/canvas-view.js';
import { bindMenus } from '../shared/menus.js';
import { UI, Dropdown } from '../map/js/tilemap/UI.js';
bindMenus();
const $ = id => document.getElementById(id);
const projectState = await openProjectState('.tileset-session.json', { legacy: { sheet: 'tmg-tileset-workspace' } });
window.addEventListener('tmg-project-save-error', event => { $('sheetStatus').textContent = 'Draft save failed: ' + event.detail; });
const saveFile = options => saveToolFile(options, () => UI.alert('Open a project in TMG first.', 'Save'));
let sheet = { format: 'tmg-tileset', version: 1, name: 'tileset', width: 256, height: 256, tileWidth: 32, tileHeight: 32, items: [] };
let selected = -1, tool = 'select', showGrid = true, drag = null;
const images = new Map(), undo = [], redo = [];
function validSize(data) {
  return [data.width, data.height].every(n => Number.isInteger(n) && n > 0 && n <= 4096) && [data.tileWidth, data.tileHeight].every(n => Number.isInteger(n) && n > 0 && n <= 512) && data.width % data.tileWidth === 0 && data.height % data.tileHeight === 0;
}
function validate(data) {
  if (data?.format !== 'tmg-tileset' || !validSize(data) || typeof data.name !== 'string' || !Array.isArray(data.items) || data.items.length > 256) throw Error('Invalid Tile Set file. Image size must be a multiple of the tile size.');
  for (const item of data.items) {
    if (typeof item.name !== 'string' || typeof item.image !== 'string' || !item.image.startsWith('data:image/') || ![item.x, item.y, item.width, item.height].every(Number.isFinite) || item.x < 0 || item.y < 0 || item.width <= 0 || item.height <= 0 || item.x + item.width > data.width || item.y + item.height > data.height) throw Error('Invalid image position or size.');
  }
  return data;
}
try { const stored = projectState.get('sheet'); if (stored) sheet = validate(stored); } catch { /* Keep a fresh sheet if an old snapshot cannot be read. */ }
function imageFor(item) {
  if (!images.has(item.image)) {
    const image = new Image(); images.set(item.image, image); image.onload = () => view.render(); image.src = item.image;
  }
  return images.get(item.image);
}
function draw(ctx, camera) {
  ctx.fillStyle = '#292b2e'; ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, sheet.width, sheet.height); ctx.clip();
  for (const item of sheet.items) { const image = imageFor(item); if (image.complete && image.naturalWidth) ctx.drawImage(image, item.x, item.y, item.width, item.height); }
  if (showGrid && sheet.tileWidth * camera.zoom >= 5 && sheet.tileHeight * camera.zoom >= 5) {
    ctx.lineWidth = 1 / camera.zoom; ctx.strokeStyle = 'rgba(180,185,195,.3)'; ctx.beginPath();
    for (let x = 0; x <= sheet.width; x += sheet.tileWidth) { ctx.moveTo(x, 0); ctx.lineTo(x, sheet.height); }
    for (let y = 0; y <= sheet.height; y += sheet.tileHeight) { ctx.moveTo(0, y); ctx.lineTo(sheet.width, y); }
    ctx.stroke();
  }
  ctx.restore(); ctx.lineWidth = 1 / camera.zoom; ctx.strokeStyle = '#969696'; ctx.strokeRect(0, 0, sheet.width, sheet.height);
  const item = sheet.items[selected];
  if (item) {
    ctx.strokeStyle = '#ff8c00'; ctx.lineWidth = 2 / camera.zoom; ctx.strokeRect(item.x, item.y, item.width, item.height);
    const size = 8 / camera.zoom; ctx.fillStyle = '#ff8c00'; ctx.fillRect(item.x + item.width - size / 2, item.y + item.height - size / 2, size, size);
  }
}
const canvas = $('sheetCanvas'), view = new CanvasView(canvas, { getSize: () => sheet, onDraw: draw, maxFitZoom: 8 });
view.bindZoom();
const preset = new Dropdown($('sheetPreset'), { placeholder: 'Image size preset', onChange: value => { if (!value) return; $('sheetWidth').value = value; $('sheetHeight').value = value; } });
preset.setOptions([{ value: '', label: 'Custom image size' }, ...[128, 256, 512, 1024, 2048].map(n => ({ value: String(n), label: n + ' × ' + n + ' px' }))]);
function checkpoint() { undo.push(structuredClone(sheet)); if (undo.length > 40) undo.shift(); redo.length = 0; }
function persist() {
  projectState.set('sheet', sheet);
}
function syncFields() {
  for (const [id, value] of Object.entries({ sheetName: sheet.name, sheetWidth: sheet.width, sheetHeight: sheet.height, tileWidth: sheet.tileWidth, tileHeight: sheet.tileHeight })) $(id).value = value;
  preset.setValue(sheet.width === sheet.height && [128,256,512,1024,2048].includes(sheet.width) ? String(sheet.width) : '', true);
}
function syncSelection() {
  const item = sheet.items[selected]; $('selectionName').textContent = item?.name || 'No image selected';
  for (const [id, key] of Object.entries({ itemX: 'x', itemY: 'y', itemWidth: 'width', itemHeight: 'height' })) { $(id).value = item?.[key] ?? ''; $(id).disabled = !item; }
  for (const id of ['applyImage', 'lowerImage', 'raiseImage', 'duplicate', 'removeImage']) $(id).disabled = !item;
}
function refresh() {
  $('sheetTitle').textContent = sheet.name; $('sheetInfo').textContent = sheet.width + ' × ' + sheet.height + ' px · ' + sheet.tileWidth + ' × ' + sheet.tileHeight + ' tiles';
  const list = $('imageList'); list.replaceChildren();
  sheet.items.forEach((item, i) => {
    const button = document.createElement('button'); button.className = i === selected ? 'active' : ''; button.title = item.name;
    const thumbnail = new Image(); thumbnail.src = item.image; thumbnail.alt = ''; button.appendChild(thumbnail); button.appendChild(document.createTextNode(item.name));
    button.onclick = () => { selected = i; refresh(); }; list.appendChild(button);
  });
  syncSelection(); view.render();
}
function changed() { persist(); refresh(); }
$('newSheet').onclick = async () => {
  const result = await UI.form([
    { id: 'name', label: 'Tile Set name', value: 'tileset' },
    { id: 'width', label: 'Image width (px)', type: 'number', min: 1, value: 256 },
    { id: 'height', label: 'Image height (px)', type: 'number', min: 1, value: 256 },
    { id: 'tileWidth', label: 'Tile width (px)', type: 'number', min: 1, value: 32 },
    { id: 'tileHeight', label: 'Tile height (px)', type: 'number', min: 1, value: 32 },
  ], 'New Tile Set');
  if (!result) return;
  if (!result.name || !validSize(result)) return UI.alert('Use image sizes up to 4096 px and tile sizes up to 512 px. Image dimensions must be multiples of the tile dimensions.');
  if (sheet.items.length && !await UI.confirm('Create a new sheet? Save the current Tile Set first if you need to keep it.')) return;
  checkpoint(); sheet = { format: 'tmg-tileset', version: 1, ...result, items: [] }; selected = -1; syncFields(); changed(); view.fitToView();
};
$('applySheet').onclick = () => {
  const values = { width: +$('sheetWidth').value, height: +$('sheetHeight').value, tileWidth: +$('tileWidth').value, tileHeight: +$('tileHeight').value };
  if (!validSize(values) || !$('sheetName').value.trim()) return UI.alert('Choose a name and image dimensions that are multiples of the tile size (image up to 4096 px, tiles up to 512 px).');
  checkpoint(); Object.assign(sheet, values, { name: $('sheetName').value.trim() });
  for (const item of sheet.items) { item.width = Math.min(item.width, sheet.width); item.height = Math.min(item.height, sheet.height); item.x = Math.min(item.x, sheet.width - item.width); item.y = Math.min(item.y, sheet.height - item.height); }
  syncFields(); changed(); view.fitToView();
};
async function importImages() {
  const files = await window.TmgOpenDialog.open({ title: 'Import images into Tile Set', multiple: true });
  if (!files?.length) return;
  if (sheet.items.length + files.length > 256) return UI.alert('A Tile Set can contain up to 256 images.');
  const additions = [];
  try {
    for (const file of files) {
      const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
      const image = new Image(); image.src = data; await image.decode(); images.set(data, image);
      const scale = Math.min(1, sheet.width / image.width, sheet.height / image.height);
      const width = Math.max(1, Math.round(image.width * scale)), height = Math.max(1, Math.round(image.height * scale));
      const offset = (sheet.items.length + additions.length) * sheet.tileWidth;
      additions.push({ name: file.name, image: data, x: Math.min(offset % sheet.width, sheet.width - width), y: Math.min(Math.floor(offset / sheet.width) * sheet.tileHeight, sheet.height - height), width, height });
    }
    checkpoint(); sheet.items.push(...additions); selected = sheet.items.length - 1; changed();
  } catch (error) { await UI.alert('Image import failed: ' + error.message); }
}
$('importImages').onclick = $('addImages').onclick = importImages;
$('applyImage').onclick = () => {
  const item = sheet.items[selected]; if (!item) return;
  const [x,y,width,height] = ['itemX','itemY','itemWidth','itemHeight'].map(id => +$(id).value);
  if (![x,y,width,height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1 || x + width > sheet.width || y + height > sheet.height) return UI.alert('Position and size must fit inside the Tile Set image.');
  checkpoint(); Object.assign(item, { x,y,width,height }); changed();
};
$('removeImage').onclick = () => { if (selected < 0) return; checkpoint(); sheet.items.splice(selected, 1); selected = Math.min(selected, sheet.items.length - 1); changed(); };
$('duplicate').onclick = () => { const item = sheet.items[selected]; if (!item || sheet.items.length >= 256) return; checkpoint(); sheet.items.push({ ...item, x: Math.min(sheet.width - item.width, item.x + sheet.tileWidth), y: Math.min(sheet.height - item.height, item.y + sheet.tileHeight) }); selected = sheet.items.length - 1; changed(); };
for (const [id, delta] of [['lowerImage', -1], ['raiseImage', 1]]) $(id).onclick = () => {
  const next = selected + delta; if (selected < 0 || next < 0 || next >= sheet.items.length) return;
  checkpoint(); [sheet.items[selected], sheet.items[next]] = [sheet.items[next], sheet.items[selected]]; selected = next; changed();
};
function history(from, to) {
  if (!from.length) return;
  to.push(structuredClone(sheet)); sheet = from.pop(); selected = -1; syncFields(); changed(); view.fitToView();
}
$('undo').onclick = () => history(undo, redo); $('redo').onclick = () => history(redo, undo);
$('saveSheet').onclick = () => saveFile({ title: 'Save Tile Set project', filename: sheet.name + '.tileset.json', text: JSON.stringify(sheet) });
$('openSheet').onclick = async () => {
  const file = await window.TmgOpenDialog.open({ title: 'Open Tile Set project', extensions: ['.tileset.json'] }); if (!file) return;
  try { const data = validate(JSON.parse(await file.text()));
    await Promise.all(data.items.map(async item => { const image = new Image(); image.src = item.image; await image.decode(); images.set(item.image, image); }));
    checkpoint(); sheet = data; selected = -1; syncFields(); changed(); view.fitToView(); } catch (error) { await UI.alert(error.message, 'Open failed'); }
};
async function outputCanvas() {
  const output = document.createElement('canvas'); output.width = sheet.width; output.height = sheet.height;
  const ctx = output.getContext('2d', { willReadFrequently: true }); ctx.imageSmoothingEnabled = false;
  for (const item of sheet.items) { const image = imageFor(item); await image.decode(); ctx.drawImage(image, item.x, item.y, item.width, item.height); }
  return output;
}
$('exportSheet').onclick = async () => {
  try { const output = await outputCanvas(); const blob = await new Promise(resolve => output.toBlob(resolve, 'image/png')); if (!blob) throw Error('Could not create the PNG.'); saveFile({ title: 'Export Tile Set PNG', filename: sheet.name + '.png', blob }); } catch (error) { await UI.alert(error.message, 'Export failed'); }
};
function setTool(value) { tool = value; $('selectTool').classList.toggle('active', value === 'select'); $('panTool').classList.toggle('active', value === 'pan'); canvas.style.cursor = value === 'pan' ? 'grab' : 'default'; }
$('selectTool').onclick = () => setTool('select'); $('panTool').onclick = () => setTool('pan');
$('fitSheet').onclick = () => view.fitToView(); $('zoomIn').onclick = () => view.zoomIn(); $('zoomOut').onclick = () => view.zoomOut();
$('toggleGrid').onclick = () => { showGrid = !showGrid; view.render(); };
canvas.addEventListener('viewchange', e => { $('zoomValue').textContent = Math.round(e.detail.zoom * 100) + '%'; });
canvas.addEventListener('pointerdown', e => {
  if (document.querySelector('[role="dialog"],.tm-modal-overlay')) return;
  if (e.button !== 0 && e.button !== 1) return;
  e.preventDefault(); canvas.setPointerCapture(e.pointerId);
  if (e.shiftKey || e.button === 1 || tool === 'pan') { drag = { pan: true, x: e.clientX, y: e.clientY }; return; }
  const point = view.screenToWorld(e.clientX, e.clientY), current = sheet.items[selected];
  const handleRadius = current ? Math.min(6 / view.zoom, current.width / 3, current.height / 3) : 0;
  const resize = current && Math.abs(point.x - current.x - current.width) <= handleRadius && Math.abs(point.y - current.y - current.height) <= handleRadius;
  if (!resize) selected = sheet.items.findLastIndex(item => point.x >= item.x && point.y >= item.y && point.x < item.x + item.width && point.y < item.y + item.height);
  const item = sheet.items[selected];
  if (item) { checkpoint(); drag = { resize, x: point.x, y: point.y, item: { ...item } }; }
  refresh();
});
canvas.addEventListener('pointermove', e => {
  if (!drag) return;
  if (drag.pan) { view.pan(e.clientX - drag.x, e.clientY - drag.y); drag.x = e.clientX; drag.y = e.clientY; return; }
  const point = view.screenToWorld(e.clientX, e.clientY), item = sheet.items[selected];
  const snap = (value, step) => Math.round(value / ($('snapGrid').checked ? step : 1)) * ($('snapGrid').checked ? step : 1);
  if (drag.resize) {
    item.width = Math.max(1, Math.min(sheet.width - item.x, snap(drag.item.width + point.x - drag.x, sheet.tileWidth)));
    item.height = Math.max(1, Math.min(sheet.height - item.y, snap(drag.item.height + point.y - drag.y, sheet.tileHeight)));
  } else {
    item.x = Math.max(0, Math.min(sheet.width - item.width, snap(drag.item.x + point.x - drag.x, sheet.tileWidth)));
    item.y = Math.max(0, Math.min(sheet.height - item.height, snap(drag.item.y + point.y - drag.y, sheet.tileHeight)));
  }
  syncSelection(); view.render();
});
for (const event of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(event, () => { if (drag && !drag.pan) changed(); drag = null; });
window.addEventListener('keydown', e => {
  if (e.target.closest('input,textarea') || document.querySelector('[role="dialog"],.tm-modal-overlay')) return;
  const key = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && key === 's') { e.preventDefault(); $('saveSheet').click(); }
  if (ctrl && key === 'z') { e.preventDefault(); (e.shiftKey ? $('redo') : $('undo')).click(); }
  if (ctrl && key === 'y') { e.preventDefault(); $('redo').click(); }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); $('removeImage').click(); }
  if (!ctrl && key === 'f') view.fitToView();
});
syncFields(); refresh();
projectState.set('sheet', sheet);
