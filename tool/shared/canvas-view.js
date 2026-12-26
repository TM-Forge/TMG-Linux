// Owner: Time And Time Studio
// Camera coordinates are CSS pixels; the backing canvas follows the viewport,
// never the (possibly very large) map or image size.
export class CanvasView {
  constructor(canvas, { getSize, onDraw, maxFitZoom = 1 } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    this.maxFitZoom = maxFitZoom;
    this.getSize = getSize;
    this.onDraw = onDraw;
    this.zoom = 1;
    this.panX = this.panY = 0;
    this.autoFit = true;
    this.observer = new ResizeObserver(() => this.resizeViewport());
    this.observer.observe(canvas.parentElement);
  }
  resizeViewport() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.ceil(this.width * dpr);
    this.canvas.height = Math.ceil(this.height * dpr);
    if (this.autoFit) this.fitToView(); else this.render();
  }
  fitToView() {
    const size = this.getSize?.();
    if (!size || !this.width || !this.height) return;
    this.autoFit = true;
    this.zoom = Math.max(.001, Math.min(this.maxFitZoom, Math.max(1, this.width - 48) / size.width, Math.max(1, this.height - 48) / size.height));
    this.panX = (this.width - size.width * this.zoom) / 2;
    this.panY = (this.height - size.height * this.zoom) / 2;
    this.render();
  }
  setZoom(value, x = this.width / 2, y = this.height / 2) {
    const next = Math.max(.001, Math.min(16, value));
    const ratio = next / this.zoom;
    this.panX = x - (x - this.panX) * ratio;
    this.panY = y - (y - this.panY) * ratio;
    this.zoom = next;
    this.autoFit = false;
    this.render();
  }
  zoomIn() { this.setZoom(this.zoom * 1.25); }
  zoomOut() { this.setZoom(this.zoom / 1.25); }
  pan(dx, dy) { this.autoFit = false; this.panX += dx; this.panY += dy; this.render(); }
  screenToWorld(x, y) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: (x - rect.left - this.panX) / this.zoom, y: (y - rect.top - this.panY) / this.zoom };
  }
  render() {
    if (!this.width || !this.height) return;
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / this.width, 0, 0, this.canvas.height / this.height, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.save();
    ctx.translate(this.panX, this.panY);
    ctx.scale(this.zoom, this.zoom);
    ctx.imageSmoothingEnabled = false;
    if (this.onDraw) this.onDraw(ctx, this); else this.paint(ctx);
    ctx.restore();
    this.canvas.dispatchEvent(new CustomEvent('viewchange', { detail: { zoom: this.zoom } }));
  }
  bindZoom() {
    this.canvas.addEventListener('wheel', e => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      this.setZoom(this.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });
  }
}
