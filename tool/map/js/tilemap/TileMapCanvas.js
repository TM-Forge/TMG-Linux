// Owner: Time And Time Studio
import { CanvasView } from '../../../shared/canvas-view.js';

export class TileMapCanvas extends CanvasView {
  constructor(canvas, { palette, getMap, onChange } = {}) {
    super(canvas, { getSize: () => { const m = getMap(); return m && { width: m.columns * m.tileWidth, height: m.rows * m.tileHeight }; } });
    this.getMap = getMap; this.palette = palette; this.onChange = onChange || (() => {});
    this.showGrid = true; this.tool = 'draw'; this.histories = new WeakMap();
    this.selection = null; this.clipboard = null;
    this.bindZoom(); this._bindEvents();
  }
  get history() {
    const m = this.getMap(); if (!m) return { undo: [], redo: [] };
    if (!this.histories.has(m)) this.histories.set(m, { undo: [], redo: [] });
    return this.histories.get(m);
  }
  screenToCell(x, y) {
    const point = this.screenToWorld(x, y), m = this.getMap();
    return { col: Math.floor(point.x / (m?.tileWidth || 1)), row: Math.floor(point.y / (m?.tileHeight || 1)) };
  }
  paint(ctx) {
    const m = this.getMap(); if (!m) return;
    const width = m.columns * m.tileWidth, height = m.rows * m.tileHeight;
    ctx.fillStyle = '#292b2e'; ctx.fillRect(0, 0, width, height);
    const c0 = Math.max(0, Math.floor(-this.panX / this.zoom / m.tileWidth));
    const r0 = Math.max(0, Math.floor(-this.panY / this.zoom / m.tileHeight));
    const c1 = Math.min(m.columns, Math.ceil((this.width - this.panX) / this.zoom / m.tileWidth));
    const r1 = Math.min(m.rows, Math.ceil((this.height - this.panY) / this.zoom / m.tileHeight));
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) {
      if (m.matrix[r][c] > 0) this.palette?.drawTile(ctx, m.matrix[r][c], c * m.tileWidth, r * m.tileHeight, m.tileWidth, m.tileHeight);
    }
    ctx.lineWidth = 1 / this.zoom;
    if (this.showGrid && m.tileWidth * this.zoom >= 4 && m.tileHeight * this.zoom >= 4) {
      ctx.strokeStyle = '#494d53'; ctx.beginPath();
      for (let c = c0; c <= c1; c++) { ctx.moveTo(c * m.tileWidth, 0); ctx.lineTo(c * m.tileWidth, height); }
      for (let r = r0; r <= r1; r++) { ctx.moveTo(0, r * m.tileHeight); ctx.lineTo(width, r * m.tileHeight); }
      ctx.stroke();
    }
    ctx.strokeStyle = '#969696'; ctx.strokeRect(0, 0, width, height);
    if (this.selection) {
      const { c0, r0, c1, r1 } = this._normalizedSelection();
      ctx.fillStyle = 'rgba(255,140,0,.12)'; ctx.strokeStyle = '#ff8c00'; ctx.lineWidth = 2 / this.zoom;
      const box = [c0 * m.tileWidth, r0 * m.tileHeight, (c1 - c0 + 1) * m.tileWidth, (r1 - r0 + 1) * m.tileHeight];
      ctx.fillRect(...box); ctx.strokeRect(...box);
    }
  }
  resizeToMap() { this.selection = null; this.resizeViewport(); this.fitToView(); }
  resetHistory() { const m = this.getMap(); if (m) this.histories.delete(m); }
  pushHistory() {
    this.history.undo.push(JSON.stringify(this.getMap().matrix));
    if (this.history.undo.length > 100) this.history.undo.shift(); this.history.redo = [];
  }
  undo() {
    const m = this.getMap(), h = this.history; if (!m || !h.undo.length) return;
    h.redo.push(JSON.stringify(m.matrix)); m.matrix = JSON.parse(h.undo.pop()); this.render(); this.onChange();
  }
  redo() {
    const m = this.getMap(), h = this.history; if (!m || !h.redo.length) return;
    h.undo.push(JSON.stringify(m.matrix)); m.matrix = JSON.parse(h.redo.pop()); this.render(); this.onChange();
  }
  placeTile(col, row, id) {
    if (this.getMap()?.setTile(col, row, id)) { this.render(); this.onChange(); }
  }
  floodFill(col, row, id) {
    const m = this.getMap(), target = m?.getTile(col, row);
    if (target == null || target === id) return;
    const queue = [[col, row]];
    while (queue.length) {
      const [c, r] = queue.pop();
      if (m.getTile(c, r) !== target) continue;
      m.setTile(c, r, id); queue.push([c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]);
    }
    this.render(); this.onChange();
  }
  _normalizedSelection() {
    const s = this.selection;
    return { c0: Math.min(s.c0, s.c1), c1: Math.max(s.c0, s.c1), r0: Math.min(s.r0, s.r1), r1: Math.max(s.r0, s.r1) };
  }
  copySelection() {
    if (!this.selection) return;
    const { c0, c1, r0, r1 } = this._normalizedSelection();
    this.clipboard = this.getMap().matrix.slice(r0, r1 + 1).map(row => row.slice(c0, c1 + 1));
  }
  pasteAt(col, row) {
    if (!this.clipboard || !this.getMap()) return;
    this.pushHistory();
    this.clipboard.forEach((line, r) => line.forEach((id, c) => this.getMap().setTile(col + c, row + r, id)));
    this.render(); this.onChange();
  }
  toggleGrid() { this.showGrid = !this.showGrid; this.render(); }
  setTool(tool) { this.tool = tool; this.selection = null; this.canvas.style.cursor = tool === 'pan' ? 'grab' : 'crosshair'; this.render(); }
  _bindEvents() {
    const canvas = this.canvas;
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
      if (document.querySelector('[role="dialog"], .tm-modal-overlay')) return;
      e.preventDefault(); canvas.setPointerCapture(e.pointerId);
      if (e.button === 1 || e.shiftKey || this.tool === 'pan') { this.drag = { pan: true, x: e.clientX, y: e.clientY }; return; }
      const { col, row } = this.screenToCell(e.clientX, e.clientY);
      if (this.getMap()?.getTile(col, row) == null) return;
      this.drag = { col, row, erase: e.button === 2 };
      if (this.tool === 'select') { this.selection = { c0: col, r0: row, c1: col, r1: row }; this.render(); return; }
      this.pushHistory();
      const id = e.button === 2 || this.tool === 'erase' ? 0 : this.palette?.getSelectedTileId() || 0;
      if (this.tool === 'fill') this.floodFill(col, row, id); else this.placeTile(col, row, id);
    });
    canvas.addEventListener('pointermove', e => {
      const cell = this.screenToCell(e.clientX, e.clientY);
      canvas.dispatchEvent(new CustomEvent('cellchange', { detail: cell }));
      if (!this.drag) return;
      if (this.drag.pan) { this.pan(e.clientX - this.drag.x, e.clientY - this.drag.y); this.drag.x = e.clientX; this.drag.y = e.clientY; return; }
      const m = this.getMap(); if (!m) return;
      const col = Math.max(0, Math.min(m.columns - 1, cell.col)), row = Math.max(0, Math.min(m.rows - 1, cell.row));
      if (this.tool === 'select') { this.selection.c1 = col; this.selection.r1 = row; this.render(); return; }
      if (this.tool === 'fill') return;
      const dx = col - this.drag.col, dy = row - this.drag.row, steps = Math.max(Math.abs(dx), Math.abs(dy));
      const id = this.drag.erase || this.tool === 'erase' ? 0 : this.palette?.getSelectedTileId() || 0;
      for (let i = 1; i <= steps; i++) m.setTile(Math.round(this.drag.col + dx * i / steps), Math.round(this.drag.row + dy * i / steps), id);
      this.drag.col = col; this.drag.row = row; this.render(); this.onChange();
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, () => { this.drag = null; });
    canvas.addEventListener('dblclick', e => { if (this.tool === 'select' && this.clipboard) { const cell = this.screenToCell(e.clientX, e.clientY); this.pasteAt(cell.col, cell.row); } });
    window.addEventListener('keydown', e => {
      if (e.target.closest('input,textarea,[contenteditable="true"]') || document.querySelector('[role="dialog"],.tm-modal-overlay')) return;
      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) { e.preventDefault(); this.undo(); }
        if (key === 'y' || key === 'z' && e.shiftKey) { e.preventDefault(); this.redo(); }
        if (key === 'c' && this.selection) { e.preventDefault(); this.copySelection(); }
        if (key === 'v' && this.selection && this.clipboard) { e.preventDefault(); const { c0, r0 } = this._normalizedSelection(); this.pasteAt(c0, r0); }
      }
    });
  }
}
