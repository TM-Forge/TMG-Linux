// Owner: Time And Time Studio
// Date: 2026-09-29 09:52 +0700

(function () {
  "use strict";

  // ==================== STATE ====================
  const state = {
    width: 64,
    height: 64,
    pixels: null,
    frames: [], // frames[f] = array of per-layer pixel buffers (one per layer, bottom -> top)
    layers: [], // [{name, visible, opacity}] bottom -> top, shared by every frame
    activeLayer: 0,
    currentFrame: 0,
    tool: "pencil",
    lastPaintTool: "pencil", // remembers pencil/eraser so the eyedropper can hand control back
    color: { r: 94, g: 234, b: 212, a: 255 },
    scaleFromCenter: false, // touch-friendly stand-in for holding Ctrl while resizing a selection
    subtractSelect: false, // pixel-select tool removes pixels instead of adding them
    pselecting: null, // {subtract} while painting a pixel-by-pixel selection
    mirrorX: false,
    mirrorY: false,
    zoom: 4,
    brushSize: 1, // shared by pencil and eraser
    rotation: 0, // degrees, view-only (does not touch pixel data)
    panX: 0,
    panY: 0,
    undoStack: [],
    redoStack: [],
    dirty: false, // true once the canvas differs from the last save/load
    sessionWanted: false, // a canvas exists that was never written to a .pixel.json (a new, not-yet-drawn project counts)
    isDrawing: false,
    lastPixel: null,
    activePointerId: null,
    showGrid: true,
    onionSkin: false,
    hoverPixel: null, // {x, y} last hovered cell, or null when pointer is off-canvas
    selection: null, // {x, y, w, h} in pixel coords, or null
    selecting: null, // {startX, startY} while a marquee drag is in progress
    floating: null, // {data, x, y, w, h} the picked-up selection while it's being moved
    movingSelection: null, // {startX, startY, origX, origY} while dragging a floating selection
    resizing: null, // {handle, origRect, origData, origW, origH} while dragging a resize handle
  };

  const MIN_ZOOM = 0.5;
  const MAX_ZOOM = 64;

  // ==================== DOM REFS ====================
  const displayCanvas = document.getElementById("display-canvas");
  const ctx = displayCanvas.getContext("2d", { willReadFrequently: true });
  const overlayCanvas = document.getElementById("overlay-canvas");
  const overlayCtx = overlayCanvas.getContext("2d", { willReadFrequently: true });
  const btnSelect = document.getElementById("btn-select");
  const btnGrid = document.getElementById("btn-grid");
  const btnOnion = document.getElementById("btn-onion");
  const inputWidth = document.getElementById("input-width");
  const inputHeight = document.getElementById("input-height");
  const colorWheel = document.getElementById("color-wheel");
  const wheelCtx = colorWheel.getContext("2d", { willReadFrequently: true });
  const wheelDot = document.getElementById("wheel-dot");
  const valueSlider = document.getElementById("value-slider");
  const colorSwatch = document.getElementById("color-swatch");
  const hexInput = document.getElementById("hex-input");
  const btnPencil = document.getElementById("btn-pencil");
  const btnEraser = document.getElementById("btn-eraser");
  const btnEyedropper = document.getElementById("btn-eyedropper");
  const brushSizeNumber = document.getElementById("brush-size-number");
  const layerList = document.getElementById("layer-list");
  const btnLayerAdd = document.getElementById("btn-layer-add");
  const btnLayerDup = document.getElementById("btn-layer-dup");
  const btnLayerUp = document.getElementById("btn-layer-up");
  const btnLayerDown = document.getElementById("btn-layer-down");
  const btnLayerDelete = document.getElementById("btn-layer-delete");
  const layerOpacity = document.getElementById("layer-opacity");
  const layerOpacityValue = document.getElementById("layer-opacity-value");
  const brushSizeSlider = document.getElementById("brush-size-slider");
  const brushPreview = document.getElementById("brush-preview");
  const sizeLabel = document.getElementById("size-label");
  const frameLabel = document.getElementById("frame-label");
  const btnFramePrev = document.getElementById("btn-frame-prev");
  const btnFrameNext = document.getElementById("btn-frame-next");
  const btnFrameAdd = document.getElementById("btn-frame-add");
  const btnFrameCopy = document.getElementById("btn-frame-copy");
  const btnFrameDelete = document.getElementById("btn-frame-delete");
  const btnFramePlay = document.getElementById("btn-frame-play");
  const fpsInput = document.getElementById("fps-input");
  const COARSE_POINTER = window.matchMedia("(pointer: coarse)");
  const btnScaleCenter = document.getElementById("btn-scale-center");
  const btnSelectPixel = document.getElementById("btn-select-pixel");
  const btnSelectSubtract = document.getElementById("btn-select-subtract");
  const btnFlipX = document.getElementById("btn-flip-x");
  const btnFlipY = document.getElementById("btn-flip-y");
  const btnMirrorX = document.getElementById("btn-mirror-x");
  const btnMirrorY = document.getElementById("btn-mirror-y");
  const btnRotateLeft = document.getElementById("btn-rotate-left");
  const btnRotateRight = document.getElementById("btn-rotate-right");
  const btnResetView = document.getElementById("btn-reset-view");
  const btnUndo = document.getElementById("btn-undo");
  const btnRedo = document.getElementById("btn-redo");
  const projectSelect = document.getElementById("project-select");
  const projectName = document.getElementById("project-name");
  const canvasWrapper = document.getElementById("canvas-wrapper");
  // Position/size/zoom/rotation used to live in the tool's own status
  // strip; they show in the studio's bottom bar now (same-origin parent
  // document). Empty slots stay hidden through the bar's :empty rule.
  function setToolStatus(id, text) {
    try {
      if (window.parent === window) return;
      const el = window.parent.document.getElementById(id);
      if (el) el.textContent = text;
    } catch (err) {}
  }
  function clearToolStatus() {
    ["tool-pos", "tool-size", "tool-zoom", "tool-rot"].forEach(function (id) {
      setToolStatus(id, "");
    });
  }

  // Status lines (save/export results, project notices) go to the studio's
  // Output panel - the tool has no status strip of its own anymore.
  function flashStatus(msg, cls) {
    if (!msg) return;
    try {
      if (window.parent && window.parent !== window && typeof window.parent.addOutput === "function") {
        window.parent.addOutput(msg, cls === "err" ? "error" : cls === "ok" ? "info" : "stdout");
      }
    } catch (err) {}
  }

  // ==================== PIXEL BUFFER ====================
  function createPixels(w, h) {
    return new Uint8Array(w * h * 4);
  }

  function setPixel(data, w, x, y, r, g, b, a) {
    const i = (y * w + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
  }

  function copyPixels(src, dst) {
    dst.set(src);
  }

  // ==================== CANVAS SETUP ====================
  // The canvas element's own CSS box always stays at 1 CSS px per
  // pixel. Panning, zooming and rotating are all pure view transforms
  // applied via a single CSS transform, so they never touch pixel
  // data and getCanvasCoords() only has to invert one matrix.
  function setupCanvas(framesOverride, layersOverride) {
    stopPlayback();
    localProjectClosed = false;
    const w = state.width;
    const h = state.height;
    if (framesOverride && framesOverride.length) {
      state.frames = framesOverride;
      state.layers = layersOverride && layersOverride.length ? layersOverride : [makeLayer("Layer 1")];
    } else {
      state.layers = [makeLayer("Layer 1")];
      state.frames = [[createPixels(w, h)]];
    }
    state.currentFrame = 0;
    state.activeLayer = state.layers.length - 1;
    state.pixels = state.frames[0][state.activeLayer];

    displayCanvas.width = w;
    displayCanvas.height = h;
    displayCanvas.style.width = w + "px";
    displayCanvas.style.height = h + "px";

    resizeOverlayCanvas();

    ctx.imageSmoothingEnabled = false;

    state.rotation = 0;
    centerCanvas();
    clearSelection();

    state.undoStack = [];
    state.redoStack = [];
    saveState();
    state.dirty = false; // a freshly built canvas starts clean

    setToolStatus("tool-size", w + " \u00d7 " + h);
    updateFrameLabel();
    renderLayerList();
    render();
  }

  // The overlay canvas (grid / hover / selection) is drawn straight in
  // screen space rather than riding the display canvas's own CSS
  // transform: at small canvas sizes (e.g. 64x64) a hairline drawn into
  // that tiny raster and then scaled up by the transform becomes a
  // fraction of a raster pixel wide and all but disappears. Sizing the
  // overlay to the actual on-screen viewport (with a devicePixelRatio
  // scale for crispness on high-DPI screens) means every line is drawn
  // at full screen resolution and stays a clean, constant CSS-pixel
  // width no matter how far zoomed in or out we are.
  function resizeOverlayCanvas() {
    const rect = canvasWrapper.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const cssW = Math.max(1, Math.round(rect.width));
    const cssH = Math.max(1, Math.round(rect.height));
    overlayCanvas.width = Math.max(1, Math.round(cssW * dpr));
    overlayCanvas.height = Math.max(1, Math.round(cssH * dpr));
    overlayCanvas.style.width = cssW + "px";
    overlayCanvas.style.height = cssH + "px";
    overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // Positions pan so the canvas's own center sits at the middle of the
  // workspace, honoring whatever zoom/rotation is currently set.
  function centerCanvas() {
    const rect = canvasWrapper.getBoundingClientRect();
    const offset = toScreenOffset(state.width / 2, state.height / 2, state.zoom, state.rotation);
    state.panX = rect.width / 2 - offset.x;
    state.panY = rect.height / 2 - offset.y;
  }

  // ==================== RENDER ====================
  // Scratch canvas reused for onion-skin layers and for compositing
  // the current frame itself, so drawImage() (which respects alpha,
  // unlike putImageData) can layer everything with correct transparency.
  const scratchCanvas = document.createElement("canvas");
  const scratchCtx = scratchCanvas.getContext("2d", { willReadFrequently: true });
  let scratchImageData = null;
  let scratchImageW = 0;
  let scratchImageH = 0;

  function drawFrameLayer(pixels, w, h, alpha, tint, dx, dy) {
    // Reuse one backing canvas + ImageData per canvas size: recreating an
    // 8 MB ImageData on every pointer move was the main source of lag on
    // large (e.g. 1920x1080) projects.
    if (scratchCanvas.width !== w || scratchCanvas.height !== h) {
      scratchCanvas.width = w;
      scratchCanvas.height = h;
    }
    if (!scratchImageData || scratchImageW !== w || scratchImageH !== h) {
      scratchImageData = scratchCtx.createImageData(w, h);
      scratchImageW = w;
      scratchImageH = h;
    }
    scratchCtx.clearRect(0, 0, w, h);
    scratchImageData.data.set(pixels);
    scratchCtx.putImageData(scratchImageData, 0, 0);
    if (tint) {
      scratchCtx.globalCompositeOperation = "source-atop";
      scratchCtx.fillStyle = tint;
      scratchCtx.fillRect(0, 0, w, h);
      scratchCtx.globalCompositeOperation = "source-over";
    }
    ctx.globalAlpha = alpha;
    ctx.drawImage(scratchCanvas, dx || 0, dy || 0);
    ctx.globalAlpha = 1;
  }

  // Flattens a frame's visible layers into one RGBA buffer (used for
  // onion skin and PNG export).
  const flatSrcCanvas = document.createElement("canvas");
  const flatSrcCtx = flatSrcCanvas.getContext("2d", { willReadFrequently: true });
  let flatSrcImageData = null;
  let flatSrcImageW = 0;
  let flatSrcImageH = 0;
  const flatOutCanvas = document.createElement("canvas");
  const flatOutCtx = flatOutCanvas.getContext("2d", { willReadFrequently: true });
  function flattenFrame(cels) {
    const w = state.width, h = state.height;
    if (flatSrcCanvas.width !== w || flatSrcCanvas.height !== h) {
      flatSrcCanvas.width = w;
      flatSrcCanvas.height = h;
    }
    if (!flatSrcImageData || flatSrcImageW !== w || flatSrcImageH !== h) {
      flatSrcImageData = flatSrcCtx.createImageData(w, h);
      flatSrcImageW = w;
      flatSrcImageH = h;
    }
    if (flatOutCanvas.width !== w || flatOutCanvas.height !== h) {
      flatOutCanvas.width = w;
      flatOutCanvas.height = h;
    }
    flatOutCtx.clearRect(0, 0, w, h);
    for (let i = 0; i < cels.length; i++) {
      const layer = state.layers[i];
      if (!layer || !layer.visible) continue;
      flatSrcImageData.data.set(cels[i]);
      flatSrcCtx.putImageData(flatSrcImageData, 0, 0);
      flatOutCtx.globalAlpha = layer.opacity / 100;
      flatOutCtx.drawImage(flatSrcCanvas, 0, 0);
    }
    flatOutCtx.globalAlpha = 1;
    return new Uint8Array(flatOutCtx.getImageData(0, 0, w, h).data);
  }

  function render() {
    const w = state.width;
    const h = state.height;

    ctx.clearRect(0, 0, w, h);

    if (state.onionSkin) {
      const prev = state.frames[state.currentFrame - 1];
      const next = state.frames[state.currentFrame + 1];
      if (prev) drawFrameLayer(flattenFrame(prev), w, h, 0.35, "#3b82f6"); // previous frame, blue
      if (next) drawFrameLayer(flattenFrame(next), w, h, 0.35, "#f97316"); // next frame, orange
    }

    // Layers bottom -> top. A selection that is picked up and being
    // dragged floats directly above the layer it came from.
    const cels = state.frames[state.currentFrame];
    for (let i = 0; i < cels.length; i++) {
      const layer = state.layers[i];
      if (layer.visible) drawFrameLayer(cels[i], w, h, layer.opacity / 100, null);
      if (state.floating && i === state.activeLayer && layer.visible) {
        drawFrameLayer(state.floating.data, state.floating.w, state.floating.h, layer.opacity / 100, null, state.floating.x, state.floating.y);
      }
    }

    applyTransform();
    updateHistoryButtons();
    renderOverlay();
  }

  // Pointer moves can fire several times per display frame. Coalesce the
  // heavy pixel upload/composite into one requestAnimationFrame per frame;
  // discrete actions still call render() synchronously.
  let renderScheduled = false;
  function scheduleRender() {
    if (renderScheduled) return;
    renderScheduled = true;
    requestAnimationFrame(function () {
      renderScheduled = false;
      render();
    });
  }

  // ==================== OVERLAY (grid, hover cell, selection) ====================
  // Drawn on a separate canvas stacked on top of the display canvas so
  // none of it ever touches the actual pixel data. It shares the exact
  // same CSS transform as the display canvas (see applyTransform), so
  // line widths are given in "1 / zoom" units to stay a crisp ~1 CSS
  // pixel wide on screen no matter how far zoomed in or out we are.
  // Returns the rect (in pixel coords) that the current tool's brush
  // would actually stamp if you clicked at (cx, cy) — mirrors
  // stampBrush()'s own centering math so the hover highlight always
  // matches what pencil/eraser would draw. Always a square.
  // Mirrors a local-space highlight rect across the canvas's center
  // line on the given axis (matches the pixel math used when actually
  // stamping a mirrored stroke).
  function mirroredHighlightRect(r, axis) {
    if (axis === "x") return { x: state.width - r.x - r.w, y: r.y, w: r.w, h: r.h };
    return { x: r.x, y: state.height - r.y - r.h, w: r.w, h: r.h };
  }

  function brushHighlightRect(cx, cy) {
    if ((state.tool === "pencil" || state.tool === "eraser") && state.brushSize > 1) {
      const size = state.brushSize;
      const half = Math.floor(size / 2);
      return { x: cx - half, y: cy - half, w: size, h: size };
    }
    return { x: cx, y: cy, w: 1, h: 1 };
  }

  function renderOverlay() {
    const rect = canvasWrapper.getBoundingClientRect();
    overlayCtx.clearRect(0, 0, rect.width, rect.height);

    const w = state.width, h = state.height;
    const rad = (state.rotation * Math.PI) / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);
    // Local canvas-pixel coords -> screen coords, matching
    // toScreenOffset()'s math (rotate then scale, plus pan).
    function toScreen(lx, ly) {
      return {
        x: state.panX + state.zoom * (lx * cosR - ly * sinR),
        y: state.panY + state.zoom * (lx * sinR + ly * cosR),
      };
    }

    function pathForLocalRect(r) {
      const c0 = toScreen(r.x, r.y);
      const c1 = toScreen(r.x + r.w, r.y);
      const c2 = toScreen(r.x + r.w, r.y + r.h);
      const c3 = toScreen(r.x, r.y + r.h);
      overlayCtx.beginPath();
      overlayCtx.moveTo(c0.x, c0.y);
      overlayCtx.lineTo(c1.x, c1.y);
      overlayCtx.lineTo(c2.x, c2.y);
      overlayCtx.lineTo(c3.x, c3.y);
      overlayCtx.closePath();
    }

    const dpr = window.devicePixelRatio || 1;
    const hair = 1 / dpr; // one device pixel
    const aligned = state.rotation % 360 === 0;
    // Snap to device pixels so a 1px line stays one crisp pixel wide.
    function snap(v) { return (Math.round(v * dpr) + 0.5) / dpr; }

    if (state.showGrid && state.zoom >= 10) {
      overlayCtx.beginPath();
      for (let x = 0; x <= w; x++) {
        const p1 = toScreen(x, 0), p2 = toScreen(x, h);
        if (aligned) { const sx = snap(p1.x); overlayCtx.moveTo(sx, p1.y); overlayCtx.lineTo(sx, p2.y); }
        else { overlayCtx.moveTo(p1.x, p1.y); overlayCtx.lineTo(p2.x, p2.y); }
      }
      for (let y = 0; y <= h; y++) {
        const p1 = toScreen(0, y), p2 = toScreen(w, y);
        if (aligned) { const sy = snap(p1.y); overlayCtx.moveTo(p1.x, sy); overlayCtx.lineTo(p2.x, sy); }
        else { overlayCtx.moveTo(p1.x, p1.y); overlayCtx.lineTo(p2.x, p2.y); }
      }
      // A single hairline in a mid grey with some transparency reads on
      // both light and dark artwork without turning into a heavy mesh.
      overlayCtx.strokeStyle = state.zoom >= 8 ? "rgba(140,140,140,0.5)" : "rgba(140,140,140,0.32)";
      overlayCtx.lineWidth = hair;
      overlayCtx.stroke();
    }

    // Symmetry axis: a dashed orange line down the middle of whichever
    // axis (or axes) mirrored drawing is active on.
    if (state.mirrorX || state.mirrorY) {
      overlayCtx.save();
      overlayCtx.strokeStyle = "rgba(255,122,0,0.85)";
      overlayCtx.lineWidth = 1;
      overlayCtx.setLineDash([5, 4]);
      if (state.mirrorX) {
        const p1 = toScreen(w / 2, 0), p2 = toScreen(w / 2, h);
        overlayCtx.beginPath();
        overlayCtx.moveTo(p1.x, p1.y);
        overlayCtx.lineTo(p2.x, p2.y);
        overlayCtx.stroke();
      }
      if (state.mirrorY) {
        const p1 = toScreen(0, h / 2), p2 = toScreen(w, h / 2);
        overlayCtx.beginPath();
        overlayCtx.moveTo(p1.x, p1.y);
        overlayCtx.lineTo(p2.x, p2.y);
        overlayCtx.stroke();
      }
      overlayCtx.setLineDash([]);
      overlayCtx.restore();
    }

    // Canvas frame, drawn here at a constant 1px (a CSS box-shadow on the
    // scaled canvas element would be magnified along with the zoom).
    pathForLocalRect({ x: 0, y: 0, w: w, h: h });
    overlayCtx.strokeStyle = "#ff7a00";
    overlayCtx.lineWidth = 1.5;
    overlayCtx.stroke();

    if (state.hoverPixel && !state.isDrawing && state.tool !== "pselect") {
      const hr = brushHighlightRect(state.hoverPixel.x, state.hoverPixel.y);
      const hoverRects = [hr];
      // Under symmetry, also outline where the mirrored stroke(s) will
      // land, so you can see both sides before you draw.
      if (state.tool === "pencil" || state.tool === "eraser") {
        if (state.mirrorX) hoverRects.push(mirroredHighlightRect(hr, "x"));
        if (state.mirrorY) hoverRects.push(mirroredHighlightRect(hr, "y"));
        if (state.mirrorX && state.mirrorY) hoverRects.push(mirroredHighlightRect(mirroredHighlightRect(hr, "x"), "y"));
      }
      hoverRects.forEach(function (r, i) {
        pathForLocalRect(r);
        overlayCtx.strokeStyle = "rgba(0,0,0,0.7)";
        overlayCtx.lineWidth = 2.5;
        overlayCtx.stroke();
        pathForLocalRect(r);
        overlayCtx.strokeStyle = i === 0 ? "rgba(255,255,255,0.95)" : "rgba(255,122,0,0.9)";
        overlayCtx.lineWidth = 1;
        overlayCtx.stroke();
      });
    }

    // Pixel-select's own hover: a single filled cell, colored by what a
    // click there would do right now (green = add, orange = remove).
    if (state.tool === "pselect" && state.hoverPixel && !state.isDrawing) {
      const hp = state.hoverPixel;
      const already = pixelInSelection(state.selection, hp.x, hp.y);
      const removing = already && !(pointerShift || state.subtractSelect) ? false : (pointerShift || state.subtractSelect);
      pathForLocalRect({ x: hp.x, y: hp.y, w: 1, h: 1 });
      overlayCtx.fillStyle = already && !removing
        ? "rgba(255,255,255,0.5)"   // hovering a selected pixel: ready to move
        : removing ? "rgba(255,80,60,0.55)" : "rgba(120,230,150,0.55)";
      overlayCtx.fill();
      pathForLocalRect({ x: hp.x, y: hp.y, w: 1, h: 1 });
      overlayCtx.strokeStyle = "rgba(0,0,0,0.85)";
      overlayCtx.lineWidth = 1.5;
      overlayCtx.stroke();
    }

    const sel = state.floating
      ? { x: state.floating.x, y: state.floating.y, w: state.floating.w, h: state.floating.h, mask: state.floating.mask }
      : state.selection;
    if (sel) {
      if (sel.mask) {
        // Pixel-by-pixel selection: tint exactly the selected cells and
        // trace their outer edge. The paths are cached on the mask and
        // drawn through the view transform, so moving is cheap.
        const paths = getMaskPaths(sel);
        overlayCtx.save();
        overlayCtx.transform(state.zoom * cosR, state.zoom * sinR, -state.zoom * sinR, state.zoom * cosR, state.panX, state.panY);
        overlayCtx.translate(sel.x, sel.y);
        overlayCtx.fillStyle = "rgba(255,122,0,0.28)";
        overlayCtx.fill(paths.fill);
        overlayCtx.lineJoin = "miter";
        overlayCtx.strokeStyle = "rgba(0,0,0,0.75)";
        overlayCtx.lineWidth = 3.5 / state.zoom;
        overlayCtx.stroke(paths.edge);
        overlayCtx.strokeStyle = "#ff7a00";
        overlayCtx.lineWidth = 1.75 / state.zoom;
        overlayCtx.stroke(paths.edge);
        overlayCtx.restore();
        if (state.tool === "select") {
          pathForLocalRect(sel);
          overlayCtx.strokeStyle = "rgba(255,122,0,0.45)";
          overlayCtx.lineWidth = 1;
          overlayCtx.setLineDash([3, 4]);
          overlayCtx.stroke();
          overlayCtx.setLineDash([]);
        }
      } else {
        pathForLocalRect(sel);
        overlayCtx.fillStyle = "rgba(255,122,0,0.16)";
        overlayCtx.fill();
        pathForLocalRect(sel);
        overlayCtx.strokeStyle = "rgba(255,122,0,1)";
        overlayCtx.lineWidth = 2;
        overlayCtx.setLineDash([5, 4]);
        overlayCtx.stroke();
        overlayCtx.setLineDash([]);
      }

      // Resize handles: small filled squares at each corner/edge
      // midpoint, only once there's a settled selection to grab (not
      // while a fresh marquee is still being dragged out).
      if (state.tool === "select" && !state.selecting) {
        const pts = handlePoints(sel);
        const hs = COARSE_POINTER.matches ? 10 : 6; // handle square size, in screen px
        for (let i = 0; i < HANDLE_NAMES.length; i++) {
          const p = toScreen(pts[HANDLE_NAMES[i]].x, pts[HANDLE_NAMES[i]].y);
          overlayCtx.fillStyle = "#000000";
          overlayCtx.fillRect(p.x - hs / 2 - 1, p.y - hs / 2 - 1, hs + 2, hs + 2);
          overlayCtx.fillStyle = "#ff7a00";
          overlayCtx.fillRect(p.x - hs / 2, p.y - hs / 2, hs, hs);
        }
      }
    }
  }

  // Fill (runs of selected cells) and outline paths for a masked
  // selection, in coordinates relative to the selection's top-left.
  function getMaskPaths(sel) {
    const m = sel.mask;
    if (m._paths) return m._paths;
    const fill = new Path2D(), edge = new Path2D();
    const w = sel.w, h = sel.h;
    for (let y = 0; y < h; y++) {
      let x = 0;
      while (x < w) {
        if (!m[y * w + x]) { x++; continue; }
        const start = x;
        while (x < w && m[y * w + x]) x++;
        fill.rect(start, y, x - start, 1);
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!m[y * w + x]) continue;
        if (y === 0 || !m[(y - 1) * w + x]) { edge.moveTo(x, y); edge.lineTo(x + 1, y); }
        if (y === h - 1 || !m[(y + 1) * w + x]) { edge.moveTo(x, y + 1); edge.lineTo(x + 1, y + 1); }
        if (x === 0 || !m[y * w + x - 1]) { edge.moveTo(x, y); edge.lineTo(x, y + 1); }
        if (x === w - 1 || !m[y * w + x + 1]) { edge.moveTo(x + 1, y); edge.lineTo(x + 1, y + 1); }
      }
    }
    m._paths = { fill: fill, edge: edge };
    return m._paths;
  }

  function normalizeRect(x0, y0, x1, y1) {
    const x = Math.min(x0, x1);
    const y = Math.min(y0, y1);
    const w = Math.abs(x1 - x0) + 1;
    const h = Math.abs(y1 - y0) + 1;
    return { x: x, y: y, w: w, h: h };
  }

  function pointInRect(px, py, r) {
    return px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h;
  }

  // A selection is a bounding rect {x, y, w, h}. A pixel-by-pixel
  // selection additionally carries `mask`, a w*h Uint8Array (1 = selected)
  // relative to that rect. No mask means "the whole rect".
  function pixelInSelection(sel, px, py) {
    if (!sel) return false;
    if (px < sel.x || px >= sel.x + sel.w || py < sel.y || py >= sel.y + sel.h) return false;
    return sel.mask ? sel.mask[(py - sel.y) * sel.w + (px - sel.x)] === 1 : true;
  }

  // Lifts the selected pixels off the current layer into a floating
  // layer (clearing them underneath), so they can be dragged around
  // without touching the rest of the drawing. Only masked pixels are
  // lifted when the selection has a mask.
  function liftSelectionToFloating(rect) {
    const w = state.width, h = state.height;
    const data = new Uint8Array(rect.w * rect.h * 4);
    for (let y = 0; y < rect.h; y++) {
      const sy = rect.y + y;
      if (sy < 0 || sy >= h) continue;
      for (let x = 0; x < rect.w; x++) {
        if (rect.mask && rect.mask[y * rect.w + x] !== 1) continue;
        const sx = rect.x + x;
        if (sx < 0 || sx >= w) continue;
        const si = (sy * w + sx) * 4;
        const di = (y * rect.w + x) * 4;
        data[di] = state.pixels[si];
        data[di + 1] = state.pixels[si + 1];
        data[di + 2] = state.pixels[si + 2];
        data[di + 3] = state.pixels[si + 3];
        state.pixels[si] = 0; state.pixels[si + 1] = 0; state.pixels[si + 2] = 0; state.pixels[si + 3] = 0;
      }
    }
    state.floating = { data: data, x: rect.x, y: rect.y, w: rect.w, h: rect.h, mask: rect.mask || null };
  }

  // Stamps a floating selection back into the pixel buffer at its
  // current position, clipping anything that's been dragged off-canvas.
  function commitFloating() {
    if (!state.floating) return;
    const f = state.floating;
    const w = state.width, h = state.height;
    for (let y = 0; y < f.h; y++) {
      const dy = f.y + y;
      if (dy < 0 || dy >= h) continue;
      for (let x = 0; x < f.w; x++) {
        const dx = f.x + x;
        if (dx < 0 || dx >= w) continue;
        const si = (y * f.w + x) * 4;
        if (f.data[si + 3] === 0) continue; // don't paint transparent gaps over existing pixels
        const di = (dy * w + dx) * 4;
        state.pixels[di] = f.data[si];
        state.pixels[di + 1] = f.data[si + 1];
        state.pixels[di + 2] = f.data[si + 2];
        state.pixels[di + 3] = f.data[si + 3];
      }
    }
    state.selection = { x: f.x, y: f.y, w: f.w, h: f.h };
    if (f.mask) state.selection.mask = f.mask;
    state.floating = null;
  }

  // ---- Pixel-by-pixel selection painting ----
  function linePoints(x0, y0, x1, y1) {
    const pts = [];
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    while (true) {
      pts.push({ x: x0, y: y0 });
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 > -dx) { err -= dy; x0 += sx; }
      if (e2 < dy) { err += dx; y0 += sy; }
    }
    return pts;
  }

  function ensureSelectionMask() {
    const s = state.selection;
    if (s && !s.mask) s.mask = new Uint8Array(s.w * s.h).fill(1);
  }

  // Adds (or removes) every canvas pixel on the line (x0,y0)-(x1,y1).
  function paintSelectionLine(x0, y0, x1, y1, subtract) {
    const pts = linePoints(x0, y0, x1, y1).filter(function (p) {
      return p.x >= 0 && p.x < state.width && p.y >= 0 && p.y < state.height;
    });
    if (!pts.length) return;

    if (subtract) {
      if (!state.selection) return;
      ensureSelectionMask();
      const s = state.selection;
      let changed = false;
      pts.forEach(function (p) {
        if (p.x < s.x || p.x >= s.x + s.w || p.y < s.y || p.y >= s.y + s.h) return;
        const i = (p.y - s.y) * s.w + (p.x - s.x);
        if (s.mask[i]) { s.mask[i] = 0; changed = true; }
      });
      if (changed) s.mask._paths = null;
      return;
    }

    let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
    pts.forEach(function (p) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    });
    if (!state.selection) {
      state.selection = { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
      state.selection.mask = new Uint8Array(state.selection.w * state.selection.h);
    } else {
      ensureSelectionMask();
      const s = state.selection;
      const nx = Math.min(s.x, minX), ny = Math.min(s.y, minY);
      const nr = Math.max(s.x + s.w, maxX + 1), nb = Math.max(s.y + s.h, maxY + 1);
      if (nx !== s.x || ny !== s.y || nr - nx !== s.w || nb - ny !== s.h) {
        const nw = nr - nx, nh = nb - ny;
        const grown = new Uint8Array(nw * nh);
        for (let y = 0; y < s.h; y++) {
          grown.set(s.mask.subarray(y * s.w, (y + 1) * s.w), (y + s.y - ny) * nw + (s.x - nx));
        }
        s.x = nx; s.y = ny; s.w = nw; s.h = nh; s.mask = grown;
      }
    }
    const sel = state.selection;
    pts.forEach(function (p) { sel.mask[(p.y - sel.y) * sel.w + (p.x - sel.x)] = 1; });
    sel.mask._paths = null;
  }

  // Trims the bounding rect to the selected pixels, drops the selection
  // if nothing is left, and drops the mask if the whole rect is selected.
  function normalizeSelection() {
    const s = state.selection;
    if (!s || !s.mask) return;
    let minX = s.w, minY = s.h, maxX = -1, maxY = -1, count = 0;
    for (let y = 0; y < s.h; y++) {
      for (let x = 0; x < s.w; x++) {
        if (!s.mask[y * s.w + x]) continue;
        count++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    if (count === 0) { state.selection = null; return; }
    const nw = maxX - minX + 1, nh = maxY - minY + 1;
    if (nw !== s.w || nh !== s.h) {
      const cropped = new Uint8Array(nw * nh);
      for (let y = 0; y < nh; y++) {
        cropped.set(s.mask.subarray((y + minY) * s.w + minX, (y + minY) * s.w + minX + nw), y * nw);
      }
      s.x += minX; s.y += minY; s.w = nw; s.h = nh; s.mask = cropped;
    }
    if (count === nw * nh) delete s.mask;
  }

  // ---- Flip (mirror the pixels themselves) ----
  function flipBuffer(src, w, h, axis, ch) {
    const out = new Uint8Array(src.length);
    for (let y = 0; y < h; y++) {
      const ty = axis === "y" ? h - 1 - y : y;
      for (let x = 0; x < w; x++) {
        const tx = axis === "x" ? w - 1 - x : x;
        for (let k = 0; k < ch; k++) out[(ty * w + tx) * ch + k] = src[(y * w + x) * ch + k];
      }
    }
    return out;
  }

  // Flips the current selection in place (mirrored inside its own
  // bounds), or the whole active layer when nothing is selected.
  function flipContent(axis) {
    stopPlayback();
    if (state.floating) commitFloating();
    const hadSelection = !!state.selection;
    const rect = hadSelection ? state.selection : { x: 0, y: 0, w: state.width, h: state.height };
    liftSelectionToFloating(rect);
    const f = state.floating;
    f.data = flipBuffer(f.data, f.w, f.h, axis, 4);
    if (f.mask) f.mask = flipBuffer(f.mask, f.w, f.h, axis, 1);
    commitFloating();
    if (!hadSelection) state.selection = null;
    saveState();
    render();
  }

  function clearSelection() {
    const hadFloating = !!state.floating;
    if (state.floating) commitFloating();
    state.selection = null;
    state.selecting = null;
    state.movingSelection = null;
    state.resizing = null;
    if (hadFloating) saveState();
  }

  // ---- Resize handles ----
  // Handle names use compass points: corner handles ("nw","ne","sw","se")
  // resize both axes, edge handles ("n","s","e","w") resize one axis.
  const HANDLE_NAMES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  const HANDLE_HIT_RADIUS_SCREEN = 7; // px, on screen, independent of zoom (mouse)
  const HANDLE_HIT_RADIUS_TOUCH = 18; // px, larger target for fingers

  function handlePoints(rect) {
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    return {
      nw: { x: rect.x, y: rect.y },
      n: { x: cx, y: rect.y },
      ne: { x: rect.x + rect.w, y: rect.y },
      e: { x: rect.x + rect.w, y: cy },
      se: { x: rect.x + rect.w, y: rect.y + rect.h },
      s: { x: cx, y: rect.y + rect.h },
      sw: { x: rect.x, y: rect.y + rect.h },
      w: { x: rect.x, y: cy },
    };
  }

  // Hit-tests the resize handles of `rect` against a point in *local*
  // (canvas-pixel) coordinates. The hit radius is specified in screen
  // pixels and converted through the current zoom so handles feel the
  // same size to grab regardless of zoom level.
  function hitTestHandle(px, py, rect) {
    const pts = handlePoints(rect);
    // Fingers need a much bigger target than a mouse cursor.
    const base = COARSE_POINTER.matches ? HANDLE_HIT_RADIUS_TOUCH : HANDLE_HIT_RADIUS_SCREEN;
    // On a small selection the handles would otherwise swallow the
    // whole interior and make it impossible to drag the selection,
    // so cap the radius relative to the selection's on-screen size.
    const minSideScreen = Math.min(rect.w, rect.h) * state.zoom;
    const radiusScreen = Math.min(base, Math.max(5, minSideScreen * 0.3));
    const radius = radiusScreen / state.zoom;
    let best = null, bestDist = Infinity;
    for (let i = 0; i < HANDLE_NAMES.length; i++) {
      const name = HANDLE_NAMES[i];
      const p = pts[name];
      const dx = Math.abs(px - p.x), dy = Math.abs(py - p.y);
      if (dx <= radius && dy <= radius) {
        const d = dx * dx + dy * dy;
        if (d < bestDist) { bestDist = d; best = name; }
      }
    }
    return best;
  }

  // Computes the new selection rect while dragging `handle`, given the
  // rect it started from and the current pointer position (in local
  // pixel coords). When `symmetric` is true (Ctrl held) the rect keeps
  // its original aspect ratio and scales uniformly (both width and
  // height together) around its original center — the same behavior
  // for corner handles ("nw"/"ne"/"sw"/"se") and edge handles
  // ("n"/"s"/"e"/"w") alike. When `symmetric` is false, each handle
  // resizes only the axis/axes it touches, anchored at the opposite
  // edge/corner (the normal, non-Ctrl behavior).
  function computeResizedRect(handle, origRect, mx, my, symmetric) {
    const left = origRect.x, top = origRect.y;
    const right = origRect.x + origRect.w, bottom = origRect.y + origRect.h;
    const cx = origRect.x + origRect.w / 2, cy = origRect.y + origRect.h / 2;

    const affectsX = handle.indexOf("w") !== -1 || handle.indexOf("e") !== -1;
    const affectsY = handle.indexOf("n") !== -1 || handle.indexOf("s") !== -1;
    const isWest = handle.indexOf("w") !== -1;
    const isEast = handle.indexOf("e") !== -1;
    const isNorth = handle.indexOf("n") !== -1;
    const isSouth = handle.indexOf("s") !== -1;

    let nx = left, ny = top, nw = origRect.w, nh = origRect.h;

    if (symmetric) {
      // Derive a single uniform scale factor from however far the
      // pointer has moved along the axis (or axes) this handle
      // touches, then apply that same factor to both dimensions so
      // the aspect ratio is preserved. For a corner handle (both axes
      // affected) use whichever axis implies the larger scale, so the
      // rect always grows enough to reach the pointer.
      let scale = 1;
      if (affectsX && affectsY) {
        const halfX = isWest ? (cx - mx) : (mx - cx);
        const halfY = isNorth ? (cy - my) : (my - cy);
        const scaleX = (halfX * 2) / origRect.w;
        const scaleY = (halfY * 2) / origRect.h;
        scale = Math.max(scaleX, scaleY);
      } else if (affectsX) {
        const halfX = isWest ? (cx - mx) : (mx - cx);
        scale = (halfX * 2) / origRect.w;
      } else if (affectsY) {
        const halfY = isNorth ? (cy - my) : (my - cy);
        scale = (halfY * 2) / origRect.h;
      }

      const minScale = 1 / Math.max(origRect.w, origRect.h);
      if (scale < minScale) scale = minScale;

      nw = Math.max(1, Math.round(origRect.w * scale));
      nh = Math.max(1, Math.round(origRect.h * scale));
      nx = Math.round(cx - nw / 2);
      ny = Math.round(cy - nh / 2);
      return { x: nx, y: ny, w: nw, h: nh };
    }

    if (affectsX) {
      if (isWest) {
        nw = Math.max(1, Math.round(right - mx));
        nx = right - nw;
      } else if (isEast) {
        nw = Math.max(1, Math.round(mx - left));
        nx = left;
      }
    }

    if (affectsY) {
      if (isNorth) {
        nh = Math.max(1, Math.round(bottom - my));
        ny = bottom - nh;
      } else if (isSouth) {
        nh = Math.max(1, Math.round(my - top));
        ny = top;
      }
    }

    return { x: nx, y: ny, w: nw, h: nh };
  }

  // Per-axis scale plan. Resizing always keeps every source pixel the
  // same size, so a selection you enlarge or shrink still reads as
  // pixel art instead of a blurry/uneven resample:
  //   enlarging: every pixel becomes k x k  (x2, x3, ...)
  //   shrinking: keep every k-th pixel      (1/2, 1/3, ...)
  // The dragged size is rounded to the nearest whole-number factor, so
  // dragging to any in-between size still snaps to the closest
  // pattern-preserving fit (see patternFitRect below).
  function snapAxis(desired, orig) {
    if (desired >= orig) {
      const k = Math.max(1, Math.round(desired / orig));
      return { size: orig * k, k: k, up: true };
    }
    const k = Math.max(1, Math.round(orig / Math.max(1, desired)));
    return { size: Math.max(1, Math.floor(orig / k)), k: k, up: false };
  }

  // Fits `rect` (the raw, pixel-by-pixel drag target) to the nearest
  // pattern-preserving size on each axis, keeping the edge/corner
  // opposite the dragged handle anchored (or the center, when scaling
  // from center). Always applied -- there is no "free" scaling mode,
  // since a non-integer factor would make some source pixels render
  // larger than others.
  function patternFitRect(handle, o, rect, symmetric) {
    let ax, ay;
    if (symmetric) {
      // One shared factor keeps the proportions.
      const sc = (rect.w / o.w + rect.h / o.h) / 2;
      if (sc >= 1) {
        const k = Math.max(1, Math.round(sc));
        ax = { size: o.w * k, k: k, up: true };
        ay = { size: o.h * k, k: k, up: true };
      } else {
        const k = Math.max(1, Math.round(1 / sc));
        ax = { size: Math.max(1, Math.floor(o.w / k)), k: k, up: false };
        ay = { size: Math.max(1, Math.floor(o.h / k)), k: k, up: false };
      }
    } else {
      ax = snapAxis(rect.w, o.w);
      ay = snapAxis(rect.h, o.h);
    }
    let nx = o.x, ny = o.y;
    if (symmetric) {
      nx = Math.round(o.x + o.w / 2 - ax.size / 2);
      ny = Math.round(o.y + o.h / 2 - ay.size / 2);
    } else {
      if (handle.indexOf("w") !== -1) nx = o.x + o.w - ax.size;
      if (handle.indexOf("n") !== -1) ny = o.y + o.h - ay.size;
    }
    return { rect: { x: nx, y: ny, w: ax.size, h: ay.size }, ax: ax, ay: ay };
  }

  function axisSource(x, sw, dw, info) {
    if (info) {
      if (info.up) return Math.min(sw - 1, Math.floor(x / info.k));
      const off = Math.floor((sw - dw * info.k) / 2); // centre the kept pixels
      return Math.max(0, Math.min(sw - 1, off + x * info.k + (info.k >> 1)));
    }
    return Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / dw)); // free: nearest neighbor
  }

  // Resamples `ch`-channel pixel data (4 = RGBA, 1 = selection mask).
  // No smoothing, so pixel art stays crisp.
  function scalePixelData(src, sw, sh, dw, dh, ax, ay, ch) {
    ch = ch || 4;
    const out = new Uint8Array(dw * dh * ch);
    for (let y = 0; y < dh; y++) {
      const sy = axisSource(y, sh, dh, ay);
      for (let x = 0; x < dw; x++) {
        const sx = axisSource(x, sw, dw, ax);
        const si = (sy * sw + sx) * ch;
        const di = (y * dw + x) * ch;
        for (let k = 0; k < ch; k++) out[di + k] = src[si + k];
      }
    }
    return out;
  }

  function describeScale(info, freeSize) {
    if (!info) return freeSize + "px";
    return info.up ? "\u00d7" + info.k : "\u00f7" + info.k;
  }

  const HANDLE_CURSORS = {
    nw: "nwse-resize", se: "nwse-resize",
    ne: "nesw-resize", sw: "nesw-resize",
    n: "ns-resize", s: "ns-resize",
    e: "ew-resize", w: "ew-resize",
  };

  // Erases the pixels under the current selection (Delete/Backspace).
  function deleteSelectionContents() {
    if (state.floating) { state.floating = null; saveState(); render(); return; }
    if (!state.selection) return;
    const r = state.selection;
    const w = state.width, h = state.height;
    for (let y = 0; y < r.h; y++) {
      const py = r.y + y;
      if (py < 0 || py >= h) continue;
      for (let x = 0; x < r.w; x++) {
        if (r.mask && r.mask[y * r.w + x] !== 1) continue;
        const px = r.x + x;
        if (px < 0 || px >= w) continue;
        const i = (py * w + px) * 4;
        state.pixels[i] = 0; state.pixels[i + 1] = 0; state.pixels[i + 2] = 0; state.pixels[i + 3] = 0;
      }
    }
    saveState();
    render();
  }

  // Only updates the view transform + status text, skipping the
  // (relatively expensive) pixel buffer -> canvas upload. Used while
  // panning/zooming/rotating, where the pixel data itself never changes.
  function applyTransform() {
    const t =
      "translate(" + state.panX + "px," + state.panY + "px) " +
      "rotate(" + state.rotation + "deg) " +
      "scale(" + state.zoom + ")";
    displayCanvas.style.transform = t;
    displayCanvas.style.transformOrigin = "0 0";

    const zoomLabel = (Math.round(state.zoom * 100) / 100) + "\u00d7";
    const rotLabel = Math.round(((state.rotation % 360) + 360) % 360) + "\u00b0";
    setToolStatus("tool-zoom", zoomLabel);
    setToolStatus("tool-rot", rotLabel);

    renderOverlay();
  }

  // ==================== COORDINATE CONVERSION ====================
  // Inverts translate -> rotate -> scale to turn a screen point into
  // a continuous (unfloored) local canvas-pixel coordinate.
  function toLocal(screenX, screenY, panX, panY, zoom, rotationDeg) {
    const rect = canvasWrapper.getBoundingClientRect();
    const dx = (screenX - rect.left) - panX;
    const dy = (screenY - rect.top) - panY;
    const rad = (rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
      lx: (dx * cos + dy * sin) / zoom,
      ly: (-dx * sin + dy * cos) / zoom,
    };
  }

  // Forward-projects a local canvas point through rotate+scale only
  // (no pan), used to re-derive pan so a gesture's anchor point stays
  // fixed under the fingers/cursor.
  function toScreenOffset(lx, ly, zoom, rotationDeg) {
    const rad = (rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
      x: zoom * (lx * cos - ly * sin),
      y: zoom * (lx * sin + ly * cos),
    };
  }

  function getCanvasCoords(clientX, clientY) {
    const { lx, ly } = toLocal(clientX, clientY, state.panX, state.panY, state.zoom, state.rotation);
    return { x: Math.floor(lx), y: Math.floor(ly) };
  }

  // ==================== DRAWING ====================
  function drawPixel(x, y, r, g, b, a) {
    if (x < 0 || x >= state.width || y < 0 || y >= state.height) return;

    const w = state.width;
    setPixel(state.pixels, w, x, y, r, g, b, a);

    if (state.mirrorX) {
      const mx = w - 1 - x;
      if (mx !== x) setPixel(state.pixels, w, mx, y, r, g, b, a);
    }
    if (state.mirrorY) {
      const my = state.height - 1 - y;
      if (my !== y) setPixel(state.pixels, w, x, my, r, g, b, a);

      if (state.mirrorX) {
        const mx = w - 1 - x;
        if (mx !== x && my !== y) setPixel(state.pixels, w, mx, my, r, g, b, a);
      }
    }
  }

  function currentRGBA() {
    return state.tool === "eraser"
      ? { r: 0, g: 0, b: 0, a: 0 }
      : state.color;
  }

  // Stamps a square brush of state.brushSize centered on (cx, cy).
  // Shared by both pencil and eraser, since they only differ in the
  // RGBA value passed in (see currentRGBA()).
  function stampBrush(cx, cy, r, g, b, a) {
    const size = state.brushSize;
    if (size <= 1) {
      drawPixel(cx, cy, r, g, b, a);
      return;
    }
    const half = Math.floor(size / 2);
    const startX = cx - half;
    const startY = cy - half;
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        drawPixel(startX + dx, startY + dy, r, g, b, a);
      }
    }
  }

  function drawLine(x0, y0, x1, y1, r, g, b, a) {
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;

    while (true) {
      stampBrush(x0, y0, r, g, b, a);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 > -dx) { err -= dy; x0 += sx; }
      if (e2 < dy) { err += dx; y0 += sy; }
    }
  }

  // Reads the pixel under (x, y) straight from the pixel buffer and
  // makes it the active color. Ignores fully transparent pixels so
  // sampling empty space doesn't wipe out the current color.
  function pickColorAt(x, y) {
    if (x < 0 || x >= state.width || y < 0 || y >= state.height) return;
    const i = (y * state.width + x) * 4;
    const cels = state.frames[state.currentFrame];
    // The color you see: the topmost visible layer that has a pixel here.
    for (let l = cels.length - 1; l >= 0; l--) {
      if (!state.layers[l].visible) continue;
      if (cels[l][i + 3] === 0) continue;
      const rgb = { r: cels[l][i], g: cels[l][i + 1], b: cels[l][i + 2] };
      syncWheelFromRgb(rgb);
      applyColor(rgb);
      return;
    }
  }

  function startDraw(x, y) {
    stopPlayback();
    if (state.tool !== "eyedropper" && !state.layers[state.activeLayer].visible) setLayerVisible(state.activeLayer, true);
    const c0 = getCanvasCoords(x, y);
    const px = c0.x, py = c0.y;
    const inBounds = px >= 0 && px < state.width && py >= 0 && py < state.height;

    if (state.tool === "pselect") {
      if (!inBounds) return;
      if (state.floating) commitFloating();
      const subtract = pointerShift || state.subtractSelect;
      state.isDrawing = true;
      state.lastPixel = { x: px, y: py };
      state.hoverPixel = { x: px, y: py };
      if (!subtract && pixelInSelection(state.selection, px, py)) {
        // Landed on an already-selected pixel: don't commit to a move
        // yet. A plain click (no drag) toggles that one pixel off
        // instead, which is the far more common thing to want -- moving
        // needs an actual drag to kick in (see moveDraw).
        state.pselectPendingMove = { startX: px, startY: py };
      } else {
        state.pselecting = { subtract: subtract };
        paintSelectionLine(px, py, px, py, subtract);
      }
      updatePixelStatus(px, py);
      render();
      return;
    }

    if (state.tool === "select") {
      const activeRect = state.floating || state.selection;
      const handle = activeRect ? hitTestHandle(px, py, activeRect) : null;
      const insideActive = !!activeRect && pointInRect(px, py, activeRect);
      // Starting a brand-new marquee requires clicking on the canvas;
      // grabbing a handle or dragging the existing selection is fine
      // even if the pointer strays slightly past the edge.
      if (!handle && !insideActive && !inBounds) return;

      state.isDrawing = true;
      state.lastPixel = { x: px, y: py };
      state.hoverPixel = inBounds ? { x: px, y: py } : null;

      if (activeRect && handle) {
        // Grabbed a resize handle: lift the selection to floating (if
        // it isn't already) and remember its original pixels/rect so
        // every subsequent resize step resamples from a clean source
        // instead of compounding blur from repeated resizing.
        if (!state.floating) liftSelectionToFloating(state.selection);
        state.resizing = {
          handle: handle,
          origRect: { x: state.floating.x, y: state.floating.y, w: state.floating.w, h: state.floating.h },
          origData: state.floating.data,
          origMask: state.floating.mask,
          origW: state.floating.w,
          origH: state.floating.h,
        };
      } else if (insideActive) {
        // Clicked inside the existing selection: pick it up (lifting it
        // to a floating layer the first time) and start dragging it.
        if (!state.floating) liftSelectionToFloating(state.selection);
        state.movingSelection = { startX: px, startY: py, origX: state.floating.x, origY: state.floating.y };
      } else {
        // Clicked outside: drop any floating selection where it is and
        // start a brand-new marquee.
        if (state.floating) commitFloating();
        state.selecting = { startX: px, startY: py };
        state.selection = { x: px, y: py, w: 1, h: 1 };
      }
      if (inBounds) updatePixelStatus(px, py);
      render();
      return;
    }

    if (!inBounds) return;

    state.isDrawing = true;
    state.lastPixel = { x: px, y: py };
    state.hoverPixel = { x: px, y: py };

    if (state.tool === "eyedropper") {
      pickColorAt(px, py);
      updatePixelStatus(px, py);
      return;
    }

    const c = currentRGBA();
    stampBrush(px, py, c.r, c.g, c.b, c.a);
    updatePixelStatus(px, py);
    render();
  }

  function moveDraw(x, y, shiftKey) {
    const c0 = getCanvasCoords(x, y);
    const px = c0.x, py = c0.y;
    const inBounds = px >= 0 && px < state.width && py >= 0 && py < state.height;
    state.hoverPixel = inBounds ? { x: px, y: py } : null;
    if (inBounds) updatePixelStatus(px, py);

    if (!state.isDrawing) {
      if (state.tool === "pselect") {
        canvasWrapper.style.cursor = pixelInSelection(state.selection, px, py) && !(pointerShift || state.subtractSelect) ? "move" : "crosshair";
        renderOverlay();
        return;
      }
      if (state.tool === "select") {
        const activeRect = state.floating || state.selection;
        const handle = activeRect ? hitTestHandle(px, py, activeRect) : null;
        canvasWrapper.style.cursor = handle
          ? HANDLE_CURSORS[handle]
          : (activeRect && pointInRect(px, py, activeRect) ? "move" : "crosshair");
      }
      renderOverlay();
      return;
    }

    if (state.tool === "pselect") {
      if (state.pselectPendingMove) {
        const p = state.pselectPendingMove;
        if (px === p.startX && py === p.startY) return; // still the same cell: not a drag yet
        // The pointer left the starting cell: this is a real drag, so
        // pick the selection up and start moving it from here.
        liftSelectionToFloating(state.selection);
        state.movingSelection = { startX: p.startX, startY: p.startY, origX: state.floating.x, origY: state.floating.y };
        state.pselectPendingMove = null;
      }
      if (state.movingSelection) {
        state.floating.x = state.movingSelection.origX + (px - state.movingSelection.startX);
        state.floating.y = state.movingSelection.origY + (py - state.movingSelection.startY);
        scheduleRender();
      } else if (state.pselecting && state.lastPixel) {
        paintSelectionLine(state.lastPixel.x, state.lastPixel.y, px, py, state.pselecting.subtract);
        state.lastPixel = { x: px, y: py };
        scheduleRender();
      }
      return;
    }

    if (state.tool === "select") {
      if (state.resizing) {
        const r = state.resizing;
        const symmetric = !!shiftKey || state.scaleFromCenter;
        const rawRect = computeResizedRect(r.handle, r.origRect, px, py, symmetric);
        // Always pattern-preserving: pick the tiling that keeps every
        // source pixel the same size, even while free-dragging to an
        // arbitrary size (see patternFitRect).
        const fitted = patternFitRect(r.handle, r.origRect, rawRect, symmetric);
        const newRect = fitted.rect, ax = fitted.ax, ay = fitted.ay;
        state.floating = {
          data: scalePixelData(r.origData, r.origW, r.origH, newRect.w, newRect.h, ax, ay, 4),
          mask: r.origMask ? scalePixelData(r.origMask, r.origW, r.origH, newRect.w, newRect.h, ax, ay, 1) : null,
          x: newRect.x, y: newRect.y, w: newRect.w, h: newRect.h,
        };
        setToolStatus("tool-pos", "Scale X " + describeScale(ax, newRect.w) + " \u00b7 Y " + describeScale(ay, newRect.h) + "  (" + newRect.w + " \u00d7 " + newRect.h + ")");
        scheduleRender();
      } else if (state.movingSelection) {
        const dx = px - state.movingSelection.startX;
        const dy = py - state.movingSelection.startY;
        state.floating.x = state.movingSelection.origX + dx;
        state.floating.y = state.movingSelection.origY + dy;
        scheduleRender();
      } else if (state.selecting) {
        state.selection = normalizeRect(state.selecting.startX, state.selecting.startY, px, py);
        scheduleRender();
      }
      return;
    }

    if (!inBounds) return;

    if (state.tool === "eyedropper") {
      pickColorAt(px, py);
      state.lastPixel = { x: px, y: py };
      return;
    }

    const c = currentRGBA();
    if (state.lastPixel) {
      drawLine(state.lastPixel.x, state.lastPixel.y, px, py, c.r, c.g, c.b, c.a);
    } else {
      stampBrush(px, py, c.r, c.g, c.b, c.a);
    }

    state.lastPixel = { x: px, y: py };
    scheduleRender();
  }

  function endDraw() {
    if (!state.isDrawing) return;
    const wasEyedropper = state.tool === "eyedropper";
    const wasSelect = state.tool === "select" || state.tool === "pselect";
    state.isDrawing = false;
    state.lastPixel = null;
    state.activePointerId = null;

    if (wasSelect) {
      if (state.resizing) {
        state.resizing = null;
        commitFloating();
        saveState();
        render();
      } else if (state.movingSelection) {
        state.movingSelection = null;
        commitFloating();
        saveState();
        render();
      } else if (state.pselectPendingMove) {
        // Never turned into a drag: a plain click on a selected pixel
        // removes just that pixel.
        const p = state.pselectPendingMove;
        state.pselectPendingMove = null;
        paintSelectionLine(p.startX, p.startY, p.startX, p.startY, true);
        normalizeSelection();
        saveState();
        render();
      } else if (state.pselecting) {
        state.pselecting = null;
        normalizeSelection();
        render();
      } else if (state.selecting) {
        // A plain click with no drag (still a 1x1 rect) clears the
        // selection instead of leaving a single-pixel marquee behind.
        if (state.selection && state.selection.w <= 1 && state.selection.h <= 1) {
          state.selection = null;
        }
        state.selecting = null;
        render();
      }
      return;
    }

    if (wasEyedropper) {
      // Hand control back to whichever paint tool was active before
      // the eyedropper was picked up.
      selectTool(state.lastPaintTool || "pencil");
    } else {
      saveState();
    }
  }

  // Aborts an in-progress stroke without saving it to history — used
  // when a second touch arrives mid-stroke and the gesture switches
  // from drawing to pan/zoom/rotate.
  function cancelDraw() {
    state.isDrawing = false;
    state.lastPixel = null;
    state.activePointerId = null;
    state.selecting = null;
    state.pselecting = null;
    state.pselectPendingMove = null;
    state.movingSelection = null;
    state.resizing = null;
  }

  function updatePixelStatus(x, y) {
    setToolStatus("tool-pos", "(" + x + ", " + y + ")");
  }

  // ==================== POINTER EVENTS (drawing) ====================
  // Touch strokes are held back briefly before the first pixel is
  // committed: if a second finger lands within that window it's a
  // pinch/rotate/pan gesture, not a stroke, and the pending draw is
  // dropped instead of stamping a stray pixel. A quick single tap
  // still draws immediately once it lifts, before the window closes.
  const TOUCH_DRAW_DELAY = 80;
  let pendingTouch = null;
  let pendingTouchTimer = null;

  function clearPendingTouch() {
    if (pendingTouchTimer !== null) { clearTimeout(pendingTouchTimer); pendingTouchTimer = null; }
    pendingTouch = null;
  }

  let pointerShift = false; // Shift state as of the latest pointer event

  function onPointerDown(e) {
    pointerShift = e.shiftKey;
    if (e.button !== 0) return;
    // A second touch landing while one is already tracked means a
    // pinch/rotate/pan gesture is starting, not a new stroke.
    if (e.pointerType === "touch" && touchPoints.size >= 1) return;

    if (e.pointerType === "touch") {
      try { displayCanvas.setPointerCapture(e.pointerId); } catch (err) {}
      pendingTouch = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
      pendingTouchTimer = setTimeout(function () {
        pendingTouchTimer = null;
        if (pendingTouch && pendingTouch.pointerId === e.pointerId && touchPoints.size < 2) {
          state.activePointerId = pendingTouch.pointerId;
          startDraw(pendingTouch.x, pendingTouch.y);
        }
        pendingTouch = null;
      }, TOUCH_DRAW_DELAY);
      return;
    }

    state.activePointerId = e.pointerId;
    try { displayCanvas.setPointerCapture(e.pointerId); } catch (err) {}
    startDraw(e.clientX, e.clientY);
  }

  function onPointerMove(e) {
    pointerShift = e.shiftKey;
    if (pendingTouch && e.pointerId === pendingTouch.pointerId) {
      pendingTouch.x = e.clientX;
      pendingTouch.y = e.clientY;
    }
    if (state.activePointerId !== null && e.pointerId !== state.activePointerId) return;
    moveDraw(e.clientX, e.clientY, e.shiftKey);
  }

  function onPointerUp(e) {
    // The touch lifted before the hold-back window elapsed: treat it
    // as a completed single tap and draw+finish right away, rather
    // than losing the tap entirely.
    if (pendingTouch && e.pointerId === pendingTouch.pointerId) {
      const pt = pendingTouch;
      clearPendingTouch();
      if (touchPoints.size < 2) {
        state.activePointerId = pt.pointerId;
        startDraw(pt.x, pt.y);
        endDraw();
      }
      return;
    }
    if (state.activePointerId !== null && e.pointerId !== state.activePointerId) return;
    endDraw();
  }

  displayCanvas.addEventListener("pointerdown", onPointerDown);
  displayCanvas.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
  displayCanvas.addEventListener("pointerleave", function () {
    if (state.activePointerId === null) {
      setToolStatus("tool-pos", "\u2014");
      state.hoverPixel = null;
      renderOverlay();
    }
  });

  // ==================== PAN (mouse, right-drag) / ROTATE (mouse, middle-drag) ====================
  let isPanning = false;
  let panStartX = 0;
  let panStartY = 0;
  let panPointerId = null;

  let isRotating = false;
  let rotatePointerId = null;
  let rotateStartClientX = 0;
  let rotateStartRotation = 0;

  canvasWrapper.addEventListener("contextmenu", function (e) { e.preventDefault(); });

  canvasWrapper.addEventListener("pointerdown", function (e) {
    if (e.button === 1) {
      isRotating = true;
      rotatePointerId = e.pointerId;
      rotateStartClientX = e.clientX;
      rotateStartRotation = state.rotation;
      canvasWrapper.style.cursor = "grabbing";
      e.preventDefault();
    } else if (e.button === 2) {
      isPanning = true;
      panPointerId = e.pointerId;
      panStartX = e.clientX - state.panX;
      panStartY = e.clientY - state.panY;
      canvasWrapper.style.cursor = "grabbing";
      e.preventDefault();
    }
  });

  window.addEventListener("pointermove", function (e) {
    if (isPanning && e.pointerId === panPointerId) {
      state.panX = e.clientX - panStartX;
      state.panY = e.clientY - panStartY;
      applyTransform();
    } else if (isRotating && e.pointerId === rotatePointerId) {
      // Pivots on the canvas's own center (same as rotateBy/touch),
      // driven by how far the mouse has dragged horizontally.
      const cx = state.width / 2;
      const cy = state.height / 2;
      const before = toScreenOffset(cx, cy, state.zoom, state.rotation);
      const screenX = state.panX + before.x;
      const screenY = state.panY + before.y;

      state.rotation = rotateStartRotation + (e.clientX - rotateStartClientX) * 0.5;

      const after = toScreenOffset(cx, cy, state.zoom, state.rotation);
      state.panX = screenX - after.x;
      state.panY = screenY - after.y;
      applyTransform();
    }
  });

  window.addEventListener("pointerup", function (e) {
    if (isPanning && e.pointerId === panPointerId) {
      isPanning = false;
      panPointerId = null;
      canvasWrapper.style.cursor = state.tool === "eraser" ? "cell" : "crosshair";
    } else if (isRotating && e.pointerId === rotatePointerId) {
      isRotating = false;
      rotatePointerId = null;
      canvasWrapper.style.cursor = state.tool === "eraser" ? "cell" : "crosshair";
    }
  });

  // ==================== ZOOM (mouse wheel) ====================
  // Anchors on the cursor position so whatever's under the pointer
  // stays put as the view scales in/out.
  canvasWrapper.addEventListener("wheel", function (e) {
    e.preventDefault();
    const factor = Math.pow(1.0016, -e.deltaY);
    const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, state.zoom * factor));

    // Pivot on the canvas's own center (same as the two-finger touch
    // gesture) rather than the cursor position, so the view scales in
    // place instead of drifting toward wherever the mouse happens to be.
    const offset = toScreenOffset(state.width / 2, state.height / 2, state.zoom, state.rotation);
    const screenX = state.panX + offset.x;
    const screenY = state.panY + offset.y;
    const newOffset = toScreenOffset(state.width / 2, state.height / 2, newZoom, state.rotation);
    state.zoom = newZoom;
    state.panX = screenX - newOffset.x;
    state.panY = screenY - newOffset.y;
    applyTransform();
  }, { passive: false });

  // ==================== PAN / ZOOM / ROTATE (two-finger touch) ====================
  const touchPoints = new Map(); // pointerId -> {x, y}
  let gesture = null;
  let gestureFramePending = false;

  function touchDist(p1, p2) { return Math.hypot(p2.x - p1.x, p2.y - p1.y); }
  function touchAngle(p1, p2) { return (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI; }
  function touchMid(p1, p2) { return { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }; }

  window.addEventListener("pointerdown", function (e) {
    if (e.pointerType !== "touch") return;
    touchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (touchPoints.size === 2) {
      clearPendingTouch();
      cancelDraw();
      const pts = Array.from(touchPoints.values());
      const mid = touchMid(pts[0], pts[1]);
      // Pivot always stays on the canvas's own center — not the
      // fingers — so the canvas spins/scales in place. To avoid a
      // jump the instant the second finger lands, we don't snap pan
      // to the finger midpoint; we only track how far the midpoint
      // moves from here on and slide the (still center-pivoted) view
      // by that same delta.
      const offset0 = toScreenOffset(state.width / 2, state.height / 2, state.zoom, state.rotation);
      gesture = {
        startDist: touchDist(pts[0], pts[1]),
        startAngle: touchAngle(pts[0], pts[1]),
        startZoom: state.zoom,
        startRotation: state.rotation,
        anchorLx: state.width / 2,
        anchorLy: state.height / 2,
        startMidX: mid.x,
        startMidY: mid.y,
        startScreenX: state.panX + offset0.x,
        startScreenY: state.panY + offset0.y,
      };
    }
  });

  // Touch fires pointermove far more often than the screen can repaint,
  // so we only record the latest finger positions here and let a single
  // requestAnimationFrame callback per frame do the (heavier) transform
  // math — applying every single event immediately is what was causing
  // the stutter during pinch/rotate.
  function applyGestureFrame() {
    gestureFramePending = false;
    if (touchPoints.size !== 2 || !gesture) return;
    const pts = Array.from(touchPoints.values());
    const dist = touchDist(pts[0], pts[1]);
    const angle = touchAngle(pts[0], pts[1]);
    const mid = touchMid(pts[0], pts[1]);

    let newZoom = gesture.startZoom * (dist / gesture.startDist);
    newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, newZoom));
    const newRotation = gesture.startRotation + (angle - gesture.startAngle);

    const offset = toScreenOffset(gesture.anchorLx, gesture.anchorLy, newZoom, newRotation);
    const targetScreenX = gesture.startScreenX + (mid.x - gesture.startMidX);
    const targetScreenY = gesture.startScreenY + (mid.y - gesture.startMidY);
    state.zoom = newZoom;
    state.rotation = newRotation;
    state.panX = targetScreenX - offset.x;
    state.panY = targetScreenY - offset.y;
    applyTransform();
  }

  window.addEventListener("pointermove", function (e) {
    if (e.pointerType !== "touch" || !touchPoints.has(e.pointerId)) return;
    touchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (touchPoints.size === 2 && gesture && !gestureFramePending) {
      gestureFramePending = true;
      requestAnimationFrame(applyGestureFrame);
    }
  });

  function releaseTouch(e) {
    if (e.pointerType !== "touch") return;
    touchPoints.delete(e.pointerId);
    if (touchPoints.size < 2) gesture = null;
  }
  window.addEventListener("pointerup", releaseTouch);
  window.addEventListener("pointercancel", releaseTouch);

  // ==================== UNDO / REDO ====================
  // A history entry is an array with one pixel snapshot per layer of the
  // current frame. Only the active layer is copied; the other layers reuse
  // the previous entry's (never-mutated) snapshots. Structural changes
  // (layers added/removed/reordered, frame switch, import) reset history
  // first, so the first entry after a reset is always a full copy.
  // Pass false for history resets that aren't edits (frame navigation,
  // layer reorder) so they don't mark the project as unsaved.
  const MAX_HISTORY_BYTES = 64 * 1024 * 1024;
  let undoBytes = 0;
  let redoBytes = 0;

  function saveState(markDirty) {
    if (markDirty !== false) touchDirty();
    const cels = state.frames[state.currentFrame];
    const prev = state.undoStack[state.undoStack.length - 1];
    let addedBytes = 0;
    const snapshot = cels.map(function (cel, i) {
      if (prev && prev.length === cels.length && i !== state.activeLayer) return prev[i];
      addedBytes += cel.byteLength;
      return new Uint8Array(cel);
    });
    snapshot._bytes = addedBytes;
    state.undoStack.push(snapshot);
    undoBytes += addedBytes;
    // Drop the oldest undo states beyond both the entry count and a byte
    // budget, so a 1920x1080 project cannot balloon to hundreds of MB.
    redoBytes = 0;
    state.redoStack = [];
    while (state.undoStack.length > 2 && (state.undoStack.length > 100 || undoBytes > MAX_HISTORY_BYTES)) {
      const dropped = state.undoStack.shift();
      undoBytes -= dropped._bytes || 0;
    }
    if (undoBytes < 0) undoBytes = 0;
    updateHistoryButtons();
  }

  function restoreSnapshot(snap) {
    const cels = state.frames[state.currentFrame];
    for (let i = 0; i < cels.length && i < snap.length; i++) cels[i].set(snap[i]);
  }

  function resetHistory() {
    state.undoStack = [];
    state.redoStack = [];
    undoBytes = 0;
    redoBytes = 0;
    saveState(false); // navigation / structure bookkeeping, not a stroke
  }

  function undo() {
    if (state.undoStack.length <= 1) return;
    const current = state.undoStack.pop();
    undoBytes -= current._bytes || 0;
    state.redoStack.push(current);
    redoBytes += current._bytes || 0;
    restoreSnapshot(state.undoStack[state.undoStack.length - 1]);
    if (undoBytes < 0) undoBytes = 0;
    render();
  }

  function redo() {
    if (state.redoStack.length === 0) return;
    const next = state.redoStack.pop();
    redoBytes -= next._bytes || 0;
    state.undoStack.push(next);
    undoBytes += next._bytes || 0;
    restoreSnapshot(next);
    if (undoBytes < 0) undoBytes = 0;
    if (redoBytes < 0) redoBytes = 0;
    render();
  }

  function updateHistoryButtons() {
    btnUndo.disabled = state.undoStack.length <= 1;
    btnRedo.disabled = state.redoStack.length === 0;
  }

  // ==================== LAYERS ====================
  // Layers are shared by every frame: frame f keeps one pixel buffer
  // ("cel") per layer. state.pixels always points at the active layer's
  // cel in the current frame, so all drawing tools keep working on it.
  function makeLayer(name, visible, opacity) {
    return { name: name, visible: visible !== false, opacity: typeof opacity === "number" ? opacity : 100 };
  }

  function nextLayerName() {
    let n = state.layers.length + 1;
    const taken = state.layers.map(function (l) { return l.name; });
    while (taken.indexOf("Layer " + n) !== -1) n++;
    return "Layer " + n;
  }

  function syncActiveCel() {
    state.pixels = state.frames[state.currentFrame][state.activeLayer];
  }

  // Inserts a layer at `index` in every frame. celFor(frameIndex) supplies
  // that frame's pixel buffer. Resets undo history (structural change).
  function insertLayerAt(index, name, celFor) {
    clearSelection();
    state.layers.splice(index, 0, makeLayer(name));
    state.frames.forEach(function (cels, f) { cels.splice(index, 0, celFor(f)); });
    state.activeLayer = index;
    syncActiveCel();
    resetHistory();
    touchDirty();
    renderLayerList();
  }

  function addLayer() {
    stopPlayback();
    insertLayerAt(state.activeLayer + 1, nextLayerName(), function () {
      return createPixels(state.width, state.height);
    });
    render();
  }

  function duplicateLayer() {
    stopPlayback();
    const src = state.activeLayer;
    const name = state.layers[src].name + " copy";
    const opacity = state.layers[src].opacity;
    insertLayerAt(src + 1, name, function (f) { return new Uint8Array(state.frames[f][src]); });
    state.layers[state.activeLayer].opacity = opacity;
    renderLayerList();
    render();
  }

  function deleteLayer() {
    if (state.layers.length <= 1) return;
    stopPlayback();
    clearSelection();
    const i = state.activeLayer;
    state.layers.splice(i, 1);
    state.frames.forEach(function (cels) { cels.splice(i, 1); });
    state.activeLayer = Math.min(i, state.layers.length - 1);
    syncActiveCel();
    resetHistory();
    touchDirty();
    renderLayerList();
    render();
  }

  function moveLayer(dir) {
    const i = state.activeLayer;
    const j = i + dir; // +1 = up (towards the top of the stack)
    if (j < 0 || j >= state.layers.length) return;
    stopPlayback();
    clearSelection();
    const t = state.layers[i]; state.layers[i] = state.layers[j]; state.layers[j] = t;
    state.frames.forEach(function (cels) {
      const c = cels[i]; cels[i] = cels[j]; cels[j] = c;
    });
    state.activeLayer = j;
    syncActiveCel();
    resetHistory();
    touchDirty();
    renderLayerList();
    render();
  }

  function selectLayer(i) {
    if (i === state.activeLayer || i < 0 || i >= state.layers.length) return;
    clearSelection();
    state.activeLayer = i;
    syncActiveCel();
    renderLayerList();
    render();
  }

  function setLayerVisible(i, visible) {
    state.layers[i].visible = visible;
    touchDirty();
    renderLayerList();
    render();
  }

  function setLayerOpacity(v) {
    const n = Math.max(0, Math.min(100, parseInt(v, 10) || 0));
    state.layers[state.activeLayer].opacity = n;
    touchDirty();
    layerOpacityValue.textContent = n + "%";
    render();
  }

  const EYE_ON = '<svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><rect x="9.5" y="9.5" width="5" height="5" fill="currentColor"/></svg>';
  const EYE_OFF = '<svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" opacity=".45"/><path d="M4 20L20 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

  function startRename(row, i) {
    const nameEl = row.querySelector(".layer-name");
    const input = document.createElement("input");
    input.type = "text";
    input.className = "layer-rename";
    input.maxLength = 30;
    input.value = state.layers[i].name;
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    function finish(save) {
      if (done) return;
      done = true;
      if (save && input.value.trim()) { state.layers[i].name = input.value.trim(); touchDirty(); }
      renderLayerList();
    }
    input.addEventListener("keydown", function (ev) {
      ev.stopPropagation();
      if (ev.key === "Enter") finish(true);
      else if (ev.key === "Escape") finish(false);
    });
    input.addEventListener("blur", function () { finish(true); });
    input.addEventListener("pointerdown", function (ev) { ev.stopPropagation(); });
    input.addEventListener("dblclick", function (ev) { ev.stopPropagation(); });
  }

  // Top layer is listed first, like every layer panel.
  function renderLayerList() {
    layerList.innerHTML = "";
    for (let i = state.layers.length - 1; i >= 0; i--) {
      const layer = state.layers[i];
      const row = document.createElement("li");
      row.className = "layer-row" + (i === state.activeLayer ? " active" : "") + (layer.visible ? "" : " hidden-layer");
      const eye = document.createElement("button");
      eye.className = "layer-eye" + (layer.visible ? "" : " off");
      eye.dataset.tip = layer.visible ? "Hide layer" : "Show layer";
      eye.innerHTML = layer.visible ? EYE_ON : EYE_OFF;
      const nameEl = document.createElement("span");
      nameEl.className = "layer-name";
      nameEl.textContent = layer.name;
      nameEl.dataset.tip = "Double-click to rename";
      row.appendChild(eye);
      row.appendChild(nameEl);
      (function (idx) {
        eye.addEventListener("click", function (ev) { ev.stopPropagation(); setLayerVisible(idx, !state.layers[idx].visible); });
        row.addEventListener("click", function () { selectLayer(idx); });
        row.addEventListener("dblclick", function () { startRename(row, idx); });
      })(i);
      layerList.appendChild(row);
    }
    const active = state.layers[state.activeLayer];
    layerOpacity.value = active.opacity;
    layerOpacityValue.textContent = active.opacity + "%";
    btnLayerDelete.disabled = state.layers.length <= 1;
    btnLayerUp.disabled = state.activeLayer >= state.layers.length - 1;
    btnLayerDown.disabled = state.activeLayer <= 0;
  }

  btnLayerAdd.addEventListener("click", addLayer);
  btnLayerDup.addEventListener("click", duplicateLayer);
  btnLayerDelete.addEventListener("click", deleteLayer);
  btnLayerUp.addEventListener("click", function () { moveLayer(1); });
  btnLayerDown.addEventListener("click", function () { moveLayer(-1); });
  layerOpacity.addEventListener("input", function () { setLayerOpacity(layerOpacity.value); });


  // ==================== CUSTOM DIALOGS ====================
  // Replacements for alert/confirm/prompt that keep the editor's look.
  // Enter accepts, Escape cancels, and key events never reach the editor
  // underneath while a dialog is open.
  function uiDialog(opts) {
    return new Promise(function (resolve) {
      const overlay = document.createElement("div");
      overlay.className = "modal-overlay ui-overlay";
      const box = document.createElement("div");
      box.className = "modal ui-dialog";
      const head = document.createElement("div");
      head.className = "pmodal-hd";
      const titleEl = document.createElement("div");
      titleEl.className = "pmodal-title";
      titleEl.textContent = opts.title || "Pixel Editor";
      head.appendChild(titleEl);
      const body = document.createElement("div");
      body.className = "pmodal-bd";
      if (opts.message) {
        const msg = document.createElement("div");
        msg.className = "ui-msg";
        msg.textContent = opts.message;
        body.appendChild(msg);
      }
      let input = null;
      if (opts.prompt) {
        input = document.createElement("input");
        input.className = "ui-input";
        input.type = "text";
        input.value = opts.initial || "";
        if (opts.placeholder) input.placeholder = opts.placeholder;
        body.appendChild(input);
      }
      const foot = document.createElement("div");
      foot.className = "pmodal-ft";
      const buttons = opts.buttons || [{ label: "OK", value: true, primary: true }];
      let done = false;
      function buttonValue(b) {
        return b.collect && input ? input.value : b.value;
      }
      function finish(value) {
        if (done) return;
        done = true;
        document.removeEventListener("keydown", onKey, true);
        overlay.remove();
        resolve(value);
      }
      function defaultValue() {
        for (let i = 0; i < buttons.length; i++) {
          if (buttons[i].primary) return buttonValue(buttons[i]);
        }
        return buttonValue(buttons[buttons.length - 1]);
      }
      buttons.forEach(function (b) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "text-btn" + (b.primary ? " primary" : "");
        btn.textContent = b.label;
        btn.addEventListener("click", function () { finish(buttonValue(b)); });
        foot.appendChild(btn);
      });
      box.appendChild(head);
      box.appendChild(body);
      box.appendChild(foot);
      overlay.appendChild(box);
      function onKey(e) {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          finish(defaultValue());
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(opts.cancelValue !== undefined ? opts.cancelValue : false);
          return;
        }
        const inField = e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA");
        if (!inField && (e.ctrlKey || e.metaKey || e.altKey)) e.stopPropagation();
      }
      document.addEventListener("keydown", onKey, true);
      overlay.addEventListener("click", function (e) {
        if (e.target === overlay && opts.backdropClose !== false) {
          finish(opts.cancelValue !== undefined ? opts.cancelValue : false);
        }
      });
      document.body.appendChild(overlay);
      if (input) {
        input.focus();
        input.select();
      } else {
        const btn = foot.querySelector(".primary") || foot.lastElementChild;
        if (btn) btn.focus();
      }
    });
  }

  function uiMessage(message, title) {
    return uiDialog({ title: title, message: message, buttons: [{ label: "OK", value: true, primary: true }] });
  }

  function uiConfirm(message, title) {
    return uiDialog({
      title: title,
      message: message,
      buttons: [
        { label: "Cancel", value: false },
        { label: "OK", value: true, primary: true },
      ],
      cancelValue: false,
    });
  }

  function uiPrompt(message, initial, title, placeholder) {
    return uiDialog({
      title: title,
      message: message,
      prompt: true,
      initial: initial,
      placeholder: placeholder,
      buttons: [
        { label: "Cancel", value: null },
        { label: "Save", value: null, collect: true, primary: true },
      ],
      cancelValue: null,
    });
  }

  // ==================== NEW PROJECT (size dialog) ====================
  // File → New Project, the start screen's New and Ctrl+N all open the
  // size dialog first; Create wipes to a blank canvas of that size
  // (asking first when there are unsaved changes).
  const sizeOverlay = document.getElementById("size-overlay");
  const btnSizeCreate = document.getElementById("size-create");
  const btnSizeCancel = document.getElementById("size-cancel");

  function openSizeDialog() {
    inputWidth.value = state.width || 64;
    inputHeight.value = state.height || 64;
    sizeOverlay.hidden = false;
    inputWidth.focus();
    inputWidth.select();
  }

  function closeSizeDialog() {
    sizeOverlay.hidden = true;
  }

  function createNewCanvas() {
    openSizeDialog();
  }

  function confirmNewProject() {
    const w = parseInt(inputWidth.value, 10);
    const h = parseInt(inputHeight.value, 10);

    if (isNaN(w) || isNaN(h)) { uiMessage("Please enter valid numbers for width and height."); return; }
    if (w < 1 || h < 1) { uiMessage("Width and height must be positive."); return; }
    if (w > 2048 || h > 2048) { uiMessage("Maximum size is 2048\u00d72048."); return; }

    const create = function () {
      closeSizeDialog();
      state.width = w;
      state.height = h;
      setupCanvas();
      // An empty canvas still counts: pressing Create is a project, so it
      // gets snapshotted like any other and comes back next time — not only
      // once the first pixel lands.
      state.sessionWanted = true;
      sessionPending = true;
      scheduleSessionFlush();
      projectName.value = "";
      refreshProjectSelect();
      hideStartScreen();
      flashStatus("New project " + w + " \u00d7 " + h, "ok");
    };
    if (state.dirty) {
      uiConfirm("Start a new project? Unsaved changes will be lost.").then(function (ok) {
        if (ok) create();
      });
      return;
    }
    create();
  }

  btnSizeCreate.addEventListener("click", confirmNewProject);
  btnSizeCancel.addEventListener("click", closeSizeDialog);
  // The dialog closes only through Create/Cancel: clicking the backdrop or
  // pressing Escape does nothing.

  // ==================== START SCREEN ====================
  // Studio-style landing: shown when the tool opens with nothing to
  // restore. Only two ways in — New (size dialog) or Open (picker).
  const startScreen = document.getElementById("start-screen");
  function showStartScreen() { startScreen.style.display = "flex"; }
  function hideStartScreen() { startScreen.style.display = "none"; }
  document.getElementById("start-new").addEventListener("click", function () { createNewCanvas(); });
  document.getElementById("start-open").addEventListener("click", function () { openProjectsModal(); });

  // ==================== COLOR WHEEL ====================
  // The wheel encodes hue as angle and saturation as radius (HSV);
  // brightness/value is a separate slider since a 2D wheel can't show
  // three dimensions at once. Hex field, swatch, wheel dot and slider
  // are all kept in sync with state.color from whichever one changes.
  let wheelHue = 0;
  let wheelSat = 0;
  let wheelVal = 1;

  function hsvToRgb(h, s, v) {
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; b = 0; }
    else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; }
    else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; }
    else { r = c; g = 0; b = x; }
    return {
      r: Math.round((r + m) * 255),
      g: Math.round((g + m) * 255),
      b: Math.round((b + m) * 255),
    };
  }

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === r) h = 60 * (((g - b) / d) % 6);
      else if (max === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
    }
    if (h < 0) h += 360;
    const s = max === 0 ? 0 : d / max;
    return { h: h, s: s, v: max };
  }

  function rgbToHex(r, g, b) {
    const toHex = (n) => n.toString(16).padStart(2, "0");
    return "#" + toHex(r) + toHex(g) + toHex(b);
  }

  function drawWheel() {
    const size = colorWheel.width;
    const cx = size / 2, cy = size / 2, radius = size / 2 - 5;
    const imgData = wheelCtx.createImageData(size, size);
    const data = imgData.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = x - cx, dy = y - cy;
        const dist = Math.hypot(dx, dy);
        const i = (y * size + x) * 4;
        if (dist <= radius) {
          let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
          if (angle < 0) angle += 360;
          const sat = Math.min(dist / radius, 1);
          const rgb = hsvToRgb(angle, sat, wheelVal);
          data[i] = rgb.r; data[i + 1] = rgb.g; data[i + 2] = rgb.b;
          data[i + 3] = dist <= radius - 1 ? 255 : Math.max(0, 255 * (radius - dist));
        }
      }
    }
    wheelCtx.putImageData(imgData, 0, 0);
  }

  function positionDot() {
    const size = colorWheel.width;
    const radius = size / 2 - 5;
    const rad = (wheelHue * Math.PI) / 180;
    const dist = wheelSat * radius;
    const px = radius + Math.cos(rad) * dist;
    const py = radius + Math.sin(rad) * dist;
    wheelDot.style.left = (px / size) * 100 + "%";
    wheelDot.style.top = (py / size) * 100 + "%";
  }

  function applyColor(rgb, opts) {
    opts = opts || {};
    state.color = { r: rgb.r, g: rgb.g, b: rgb.b, a: 255 };
    if (state.tool === "eraser") selectTool("pencil");

    const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
    colorSwatch.style.background = hex;
    if (!opts.skipHex) hexInput.value = hex.toUpperCase();
  }

  // Sets the wheel/slider/hue-sat state from an RGB color (e.g. typed
  // into the hex field) and redraws everything to match.
  function syncWheelFromRgb(rgb) {
    const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    wheelHue = hsv.h;
    wheelSat = hsv.s;
    wheelVal = hsv.v;
    valueSlider.value = Math.round(wheelVal * 100);
    drawWheel();
    positionDot();
  }

  function onWheelPointer(e) {
    const rect = colorWheel.getBoundingClientRect();
    const size = rect.width;
    const radius = size / 2 - 5;
    const dx = e.clientX - rect.left - radius;
    const dy = e.clientY - rect.top - radius;
    const dist = Math.min(Math.hypot(dx, dy), radius);
    let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (angle < 0) angle += 360;

    wheelHue = angle;
    wheelSat = radius === 0 ? 0 : dist / radius;
    positionDot();

    const rgb = hsvToRgb(wheelHue, wheelSat, wheelVal);
    applyColor(rgb);
  }

  let wheelDragging = false;
  colorWheel.addEventListener("pointerdown", function (e) {
    wheelDragging = true;
    try { colorWheel.setPointerCapture(e.pointerId); } catch (err) {}
    onWheelPointer(e);
  });
  colorWheel.addEventListener("pointermove", function (e) {
    if (wheelDragging) onWheelPointer(e);
  });
  colorWheel.addEventListener("pointerup", function () { wheelDragging = false; });
  colorWheel.addEventListener("pointercancel", function () { wheelDragging = false; });

  valueSlider.addEventListener("input", function (e) {
    wheelVal = parseInt(e.target.value, 10) / 100;
    drawWheel();
    const rgb = hsvToRgb(wheelHue, wheelSat, wheelVal);
    applyColor(rgb);
  });

  function onHexInput() {
    let v = hexInput.value.trim();
    if (v[0] !== "#") v = "#" + v;
    if (!/^#[0-9a-fA-F]{6}$/.test(v)) return;
    const rgb = {
      r: parseInt(v.slice(1, 3), 16),
      g: parseInt(v.slice(3, 5), 16),
      b: parseInt(v.slice(5, 7), 16),
    };
    syncWheelFromRgb(rgb);
    applyColor(rgb, { skipHex: true });
    hexInput.value = v.toUpperCase();
  }
  hexInput.addEventListener("change", onHexInput);
  hexInput.addEventListener("blur", onHexInput);

  // ==================== SCALE FROM CENTER (touch stand-in for Ctrl) ====================
  function setScaleFromCenter(on) {
    state.scaleFromCenter = !!on;
    btnScaleCenter.classList.toggle("active", state.scaleFromCenter);
    btnScaleCenter.setAttribute("aria-pressed", state.scaleFromCenter ? "true" : "false");
  }

  function setSubtractSelect(on) {
    state.subtractSelect = !!on;
    btnSelectSubtract.classList.toggle("active", state.subtractSelect);
    btnSelectSubtract.setAttribute("aria-pressed", state.subtractSelect ? "true" : "false");
  }

  // ==================== MIRROR ====================
  function toggleMirrorX() {
    state.mirrorX = !state.mirrorX;
    btnMirrorX.classList.toggle("active", state.mirrorX);
    renderOverlay();
  }

  function toggleMirrorY() {
    state.mirrorY = !state.mirrorY;
    btnMirrorY.classList.toggle("active", state.mirrorY);
    renderOverlay();
  }

  // ==================== CANVAS AIDS (grid / onion skin) ====================
  function toggleGrid() {
    state.showGrid = !state.showGrid;
    btnGrid.classList.toggle("active", state.showGrid);
    renderOverlay();
  }

  function toggleOnionSkin() {
    state.onionSkin = !state.onionSkin;
    btnOnion.classList.toggle("active", state.onionSkin);
    render();
  }

  // ==================== ZOOM / ROTATE / VIEW ====================
  // Rotation always pivots around the canvas's own center point,
  // regardless of current pan/zoom, by re-solving pan so that the
  // screen position of (width/2, height/2) doesn't move.
  function rotateBy(deltaDeg) {
    const cx = state.width / 2;
    const cy = state.height / 2;
    const before = toScreenOffset(cx, cy, state.zoom, state.rotation);
    const screenX = state.panX + before.x;
    const screenY = state.panY + before.y;

    state.rotation += deltaDeg;

    const after = toScreenOffset(cx, cy, state.zoom, state.rotation);
    state.panX = screenX - after.x;
    state.panY = screenY - after.y;
    applyTransform();
  }

  function resetView() {
    state.rotation = 0;
    state.zoom = 4;
    centerCanvas();
    applyTransform();
  }

  // ==================== PROJECT FILES (only inside the open TMG project) ====================
  // Pixel projects are stored ONLY inside the TMG project that is
  // open: one <name>.pixel.json file each, plus a hidden .pixel-session.json
  // snapshot for unsaved work. Nothing is kept in browser storage.
  const SESSION_FILE = ".pixel-session.json";

  // Once we know a project, remember it: the studio clears
  // currentProjectPath *before* it tears this frame down, and a flush that
  // lands after that still has to write into the project we came from.
  let cachedStudioProject = "";

  function studioProject() {
    if (window.TmgSaveDialog && window.TmgSaveDialog.projectPath) {
      const p = window.TmgSaveDialog.projectPath() || "";
      if (p) cachedStudioProject = p;
      return p;
    }
    try {
      if (window.parent && window.parent !== window) {
        const p = window.parent.currentProjectPath || "";
        if (p) cachedStudioProject = p;
        return p;
      }
    } catch (err) {}
    return "";
  }

  function projectApi(route, payload) {
    return fetch(route, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function readProjectFile(project, path) {
    return fetch(
      "/api/files/read?project=" + encodeURIComponent(project) + "&path=" + encodeURIComponent(path)
    )
      .then(function (r) {
        if (!r.ok) return null;
        return r.json();
      })
      .then(function (data) {
        return data && typeof data.content === "string" ? data.content : null;
      });
  }

  function writeProjectFile(project, path, content) {
    return projectApi("/api/files/write", { project: project, path: path, content: content });
  }

  function deleteProjectFile(project, path) {
    return projectApi("/api/files/delete", { project: project, path: path });
  }

  function pixelNameFromPath(p) {
    return String(p).split("/").pop().replace(/\.pixel\.json$/i, "");
  }

  // Uint8Array <-> base64, chunked so a big canvas doesn't blow the
  // call stack on String.fromCharCode.apply.
  function bytesToBase64(bytes) {
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function base64ToBytes(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  // The dropdown lists the project's own .pixel.json files (scanned from
  // disk), so the options are the real files rather than a cached index.
  function refreshProjectSelect(selectName) {
    const project = studioProject();
    projectSelect.innerHTML = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "\u2014 Projects \u2014";
    projectSelect.appendChild(placeholder);
    if (!project) {
      projectSelect.value = "";
      return Promise.resolve([]);
    }
    return listStudioPixelFiles(project)
      .then(function (entries) {
        const names = entries.map(function (entry) { return pixelNameFromPath(entry.path); });
        names.forEach(function (name) {
          const opt = document.createElement("option");
          opt.value = name;
          opt.textContent = name;
          projectSelect.appendChild(opt);
        });
        projectSelect.value = names.indexOf(selectName) !== -1 ? selectName : "";
        return entries;
      })
      .catch(function () {
        projectSelect.value = "";
        return [];
      });
  }

  // Picking a project in the toolbar opens that file from the project.
  projectSelect.addEventListener("change", function () {
    const name = projectSelect.value;
    if (!name) return;
    loadProject(name).then(function (loaded) {
      if (!loaded) refreshProjectSelect();
    });
  });

  function serializeProjectMeta() {
    return {
      width: state.width,
      height: state.height,
      layers: state.layers.map(function (l) { return { name: l.name, visible: l.visible, opacity: l.opacity }; }),
      brushSize: state.brushSize,
      color: state.color,
      mirrorX: state.mirrorX,
      mirrorY: state.mirrorY,
      fps: getFps(),
      currentFrame: state.currentFrame,
      activeLayer: state.activeLayer,
      savedAt: Date.now(),
    };
  }

  function serializeProject() {
    const meta = serializeProjectMeta();
    meta.frames = state.frames.map(function (cels) { return cels.map(bytesToBase64); });
    return meta;
  }

  // ==================== SAVE ====================
  // One target only: a <name>.pixel.json file inside the open TMG project,
  // picked through the shared save dialog and parked in the project's
  // hidden .tmg-studio folder so the build never copies it into dist/.
  // There is no browser copy — with no project open there is nothing to
  // save into, so nothing is saved.
  function saveProject() {
    const name = projectName.value.trim();
    if (!name) { saveProjectAs(); return; }

    const project = studioProject();
    if (!project || !window.TmgSaveDialog) {
      flashStatus("No TMG project open \u2014 open a project in TMG first.", "err");
      return;
    }

    window.TmgSaveDialog.open({
      title: "Save project into " + project,
      filename: name + ".pixel.json",
      text: JSON.stringify(serializeProject()),
      folder: ".tmg-studio",
      onSaved: function (savedPath) {
        state.dirty = false;
        state.sessionWanted = false; // the canvas now lives in the .pixel.json
        sessionPending = false;
        clearSessionSnapshot();
        flashStatus("Saved to " + savedPath, "ok");
        refreshProjectSelect(name);
      },
    });
  }

  function saveProjectAs() {
    uiPrompt("", projectName.value.trim() || "", "Save Project", "project name").then(function (entered) {
      if (entered === null) return;
      const name = entered.trim().slice(0, 40);
      if (!name) return;
      projectName.value = name;
      saveProject();
    });
  }

  // ==================== LOAD ====================
  // Looks the name up among the project's .pixel.json files and opens it.
  function loadProject(name) {
    const project = studioProject();
    if (!project || !name) return Promise.resolve(false);
    return listStudioPixelFiles(project).then(function (entries) {
      const entry = entries.filter(function (e) { return pixelNameFromPath(e.path) === name; })[0];
      if (!entry) return false;
      return openStudioProject(entry, project);
    });
  }

  // Shared by browser slots and .pixel.json files from the studio
  // project. Returns true when the canvas was actually replaced (the
  // dirty check may cancel it).
  function loadProjectData(proj, name, quiet) {
    if (state.dirty) {
      return uiConfirm("Load \"" + name + "\"? Unsaved changes will be lost.").then(function (ok) {
        if (!ok) return false;
        return applyLoadedProject(proj, name, quiet);
      });
    }
    return Promise.resolve(applyLoadedProject(proj, name, quiet));
  }

  function applyLoadedProject(proj, name, quiet) {

    stopPlayback();
    state.width = proj.width;
    state.height = proj.height;
    state.brushSize = proj.brushSize || 1;
    state.mirrorX = !!proj.mirrorX;
    state.mirrorY = !!proj.mirrorY;

    // Older saves stored one flat buffer per frame; wrap those as a single layer.
    let frames, layers;
    if (proj.layers && proj.layers.length) {
      frames = proj.frames.map(function (cels) { return cels.map(base64ToBytes); });
      layers = proj.layers.map(function (l) {
        return makeLayer(l.name || "Layer", l.visible !== false, typeof l.opacity === "number" ? l.opacity : 100);
      });
    } else {
      frames = proj.frames.map(function (f) { return [base64ToBytes(f)]; });
      layers = [makeLayer("Layer 1")];
    }

    inputWidth.value = state.width;
    inputHeight.value = state.height;
    setBrushSize(state.brushSize, true);
    btnMirrorX.classList.toggle("active", state.mirrorX);
    btnMirrorY.classList.toggle("active", state.mirrorY);

    if (proj.color) {
      syncWheelFromRgb(proj.color);
      applyColor(proj.color);
    }

    setupCanvas(frames, layers);

    if (typeof proj.activeLayer === "number") {
      state.activeLayer = Math.max(0, Math.min(proj.activeLayer, state.layers.length - 1));
      state.pixels = state.frames[state.currentFrame][state.activeLayer];
    }
    if (typeof proj.fps === "number" && fpsInput) {
      fpsInput.value = Math.max(1, Math.min(60, Math.round(proj.fps)));
    }
    renderLayerList();
    if (typeof proj.currentFrame === "number" && proj.currentFrame > 0) {
      goToFrame(Math.max(0, Math.min(proj.currentFrame, state.frames.length - 1)));
    }

    projectName.value = name;
    refreshProjectSelect(name);
    state.dirty = false;
    state.sessionWanted = false; // this canvas came off disk
    hideStartScreen();
    if (!quiet && name) flashStatus("Loaded \"" + name + "\"", "ok");
    return true;
  }

  // Deletes the project's .pixel.json file(s) from the open TMG project.
  function deleteCurrentProject() {
    const name = projectName.value.trim();
    const project = studioProject();
    if (!name) { uiMessage("No project is open. Use File \u2192 Open Project to pick one."); return; }
    if (!project) {
      flashStatus("No TMG project open \u2014 open a project in TMG first.", "err");
      return;
    }
    listStudioPixelFiles(project)
      .then(function (entries) {
        const matches = entries.filter(function (e) { return pixelNameFromPath(e.path) === name; });
        if (!matches.length) { uiMessage("No saved project called \"" + name + "\"."); return; }
        return uiConfirm("Delete \"" + name + "\" from this project? This can't be undone.").then(function (ok) {
          if (!ok) return;
          return Promise.all(
            matches.map(function (entry) { return deleteProjectFile(project, entry.path); })
          ).then(function () {
            refreshProjectSelect();
            projectName.value = "";
            state.dirty = false;
            flashStatus("Deleted \"" + name + "\"", "ok");
          });
        });
      })
      .catch(function (err) {
        flashStatus("Delete failed: " + (err && err.message ? err.message : err), "err");
      });
  }

  // ==================== OPEN PROJECT MODAL ====================
  function closeProjectsModal() {
    const overlay = document.getElementById("pmodal-overlay");
    if (overlay) overlay.remove();
  }

  function openProjectsModal() {
    if (document.getElementById("pmodal-overlay")) return;
    closeProjectsModal();

    const studioPath = studioProject();

    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.id = "pmodal-overlay";
    overlay.innerHTML =
      '<div class="modal" id="pmodal" role="dialog" aria-modal="true" aria-label="Open project">' +
        '<div class="pmodal-hd"><span class="pmodal-title">Open Project</span>' +
        '<button type="button" class="icon-btn" data-close title="Close">' +
          '<svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
          '<path d="M5 5l14 14M19 5L5 19" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' +
          '<span class="sr-only">Close</span></button></div>' +
        '<div class="pmodal-bd">' +
          '<section class="pmodal-sec"><h3 id="pmodal-studio-title"></h3>' +
          '<ul class="pmodal-list" id="pmodal-studio"></ul></section>' +
        '</div>' +
        '<div class="pmodal-ft"><button type="button" class="text-btn" data-close>Close</button></div>' +
      "</div>";
    document.body.appendChild(overlay);

    const studioList = overlay.querySelector("#pmodal-studio");
    const title = overlay.querySelector("#pmodal-studio-title");

    function addRow(label, onClick) {
      const li = document.createElement("li");
      li.className = "pmodal-row";
      const nm = document.createElement("span");
      nm.className = "pmodal-name";
      nm.textContent = label;
      li.appendChild(nm);
      li.addEventListener("click", onClick);
      studioList.appendChild(li);
    }

    function emptyRow(text) {
      const li = document.createElement("li");
      li.className = "pmodal-empty";
      li.textContent = text;
      studioList.appendChild(li);
    }

    // Projects live in the open TMG project only: this list is the project's
    // own .pixel.json files. There is no browser-side copy to show.
    if (!studioPath) {
      title.textContent = "TMG project";
      emptyRow("No TMG project open \u2014 open a project in TMG first.");
    } else {
      title.textContent = "In TMG project: " + studioPath;
      const loading = document.createElement("li");
      loading.className = "pmodal-loading";
      loading.textContent = "Scanning\u2026";
      studioList.appendChild(loading);
      listStudioPixelFiles(studioPath)
        .then(function (entries) {
          studioList.innerHTML = "";
          if (!entries.length) {
            emptyRow("No .pixel.json files in this project yet.");
            return;
          }
          entries.forEach(function (entry) {
            addRow(entry.path, function () {
              Promise.resolve(openStudioProject(entry, studioPath)).then(function (loaded) {
                if (loaded) closeProjectsModal();
              });
            });
          });
        })
        .catch(function () {
          studioList.innerHTML = "";
          emptyRow("Could not read that project.");
        });
    }

    // The dialog closes only through its own buttons: a click on the
    // backdrop and the Escape key do nothing.
    Array.prototype.forEach.call(overlay.querySelectorAll("[data-close]"), function (btn) {
      btn.addEventListener("click", closeProjectsModal);
    });
  }

  // Walks the open TMG project for saved pixel projects (depth-limited,
  // so a huge tree can't stall the modal).
  function listStudioPixelFiles(project) {
    const found = [];
    function walk(folder, depth) {
      return fetch(
        "/api/files/list?project=" + encodeURIComponent(project) + "&path=" + encodeURIComponent(folder) + "&hidden=1"
      )
        .then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        })
        .then(function (data) {
          const jobs = [];
          (data.entries || []).forEach(function (entry) {
            if (entry.type === "folder") {
              if (depth < 4 && entry.name !== "node_modules" && entry.name !== ".git") jobs.push(walk(entry.path, depth + 1));
            } else if (/\.pixel\.json$/i.test(entry.name)) {
              found.push(entry);
            }
          });
          return Promise.all(jobs);
        });
    }
    return walk("", 1).then(function () {
      return found.sort(function (a, b) { return a.path.localeCompare(b.path); }).slice(0, 80);
    });
  }

  // Reads one .pixel.json out of the project and loads it; resolves to
  // true when the canvas was actually replaced (the dirty check may
  // cancel the load).
  function openStudioProject(entry, project) {
    return fetch(
      "/api/files/read?project=" + encodeURIComponent(project) + "&path=" + encodeURIComponent(entry.path)
    )
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (data) {
        const proj = JSON.parse(data.content);
        const name = entry.name.replace(/\.pixel\.json$/i, "");
        return loadProjectData(proj, name).then(function (loaded) {
          if (loaded) clearSessionSnapshot();
          return loaded;
        });
      })
      .catch(function (err) {
        flashStatus("Couldn't open " + entry.path + ": " + (err && err.message ? err.message : err), "err");
        return false;
      });
  }

  // ==================== SESSION (unsaved work snapshot) ====================
  // Drawing is snapshotted to a hidden .pixel-session.json inside the open
  // TMG project every few seconds and restored the next time the tool
  // opens; a clean canvas drops the snapshot. Browser storage is not used
  // — the project's own files are the only storage.
  let sessionPending = false;
  let sessionStored = false;
  let localProjectClosed = false;
  let sessionFlushTimer = null;
  let sessionWriteInFlight = false;
  let sessionWriteDone = null;
  let sessionWriteResolve = null;
  let sessionQueuedPromise = null;
  let sessionWriteId = 0;
  const SESSION_IDLE_FLUSH_MS = 1600;

  // The snapshot is a multi-megabyte JSON document (base64 pixels). Encode
  // and upload it in a Worker so painting at 1920x1080 never blocks the UI
  // thread while a snapshot is written.
  const sessionWorker = (function () {
    if (typeof Worker === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") return null;
    try {
      const workerSource = [
        "self.onmessage = async function (ev) {",
        "  var msg = ev.data;",
        "  try {",
        "    function bytesToBase64(bytes) {",
        "      var binary = '';",
        "      var chunk = 0x8000;",
        "      for (var i = 0; i < bytes.length; i += chunk) {",
        "        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));",
        "      }",
        "      return btoa(binary);",
        "    }",
        "    var frames = msg.frames.map(function (cels) {",
        "      return cels.map(function (bytes) { return bytesToBase64(bytes); });",
        "    });",
        "    var proj = Object.assign({}, msg.proj, { frames: frames });",
        "    var content = JSON.stringify({ name: msg.name, dirty: msg.dirty, proj: proj });",
        "    var res = await fetch(msg.url, {",
        "      method: 'POST',",
        "      headers: { 'Content-Type': 'application/json' },",
        "      body: JSON.stringify({ project: msg.project, path: msg.path, content: content })",
        "    });",
        "    if (!res.ok) throw new Error('HTTP ' + res.status);",
        "    self.postMessage({ id: msg.id, ok: true });",
        "  } catch (err) {",
        "    self.postMessage({ id: msg.id, ok: false, error: String((err && err.message) || err) });",
        "  }",
        "};"
      ].join("\n");
      const url = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
      const worker = new Worker(url);
      worker.onmessage = function (ev) {
        const msg = ev.data || {};
        if (msg.id !== sessionWriteId) return;
        sessionWriteInFlight = false;
        if (msg.ok) {
          sessionStored = true;
        } else {
          sessionPending = true;
        }
        const resolve = sessionWriteResolve;
        sessionWriteResolve = null;
        sessionWriteDone = null;
        if (resolve) resolve(!!msg.ok);
        if (sessionPending && !sessionQueuedPromise) {
          scheduleSessionFlush(msg.ok ? 1200 : 6000);
        }
      };
      worker.onerror = function () {
        if (!sessionWriteInFlight) return;
        sessionWriteInFlight = false;
        sessionPending = true;
        const resolve = sessionWriteResolve;
        sessionWriteResolve = null;
        sessionWriteDone = null;
        if (resolve) resolve(false);
        scheduleSessionFlush(6000);
      };
      return worker;
    } catch (err) {
      return null;
    }
  })();

  function scheduleSessionFlush(delay) {
    if (sessionFlushTimer) clearTimeout(sessionFlushTimer);
    sessionFlushTimer = setTimeout(function () {
      sessionFlushTimer = null;
      flushSession(false);
    }, delay == null ? SESSION_IDLE_FLUSH_MS : delay);
  }

  function touchDirty() {
    state.dirty = true;
    sessionPending = true;
    scheduleSessionFlush();
  }

  function clearSessionSnapshot() {
    if (localProjectClosed) return;
    if (!sessionStored) return;
    sessionStored = false;
    const project = studioProject();
    if (!project) return;
    deleteProjectFile(project, SESSION_FILE).catch(function () {});
  }

  function flushSession(force) {
    const project = studioProject();
    if (!project) return Promise.resolve(false);
    if (force && sessionFlushTimer) { clearTimeout(sessionFlushTimer); sessionFlushTimer = null; }
    if (localProjectClosed && !force) return Promise.resolve(false);
    // A canvas that exists but was never saved (a freshly created, not-yet-
    // drawn project) is snapshotted too — it just has nothing "pending" yet,
    // so its first write goes out on its own and later ones wait for changes.
    if (state.dirty || state.sessionWanted) {
      if (!sessionPending && sessionStored) return Promise.resolve(true);
      if (sessionWriteInFlight) {
        if (!force) return sessionWriteDone || Promise.resolve(false);
        // A forced flush (Close Project / tool frame swap) waits for the
        // current write and then writes the newest pixels.
        if (!sessionQueuedPromise) {
          const previous = sessionWriteDone || Promise.resolve(false);
          sessionQueuedPromise = previous.then(function () {
            return flushSession(true);
          }).then(function (result) {
            sessionQueuedPromise = null;
            return result;
          }, function () {
            sessionQueuedPromise = null;
            return false;
          });
        }
        return sessionQueuedPromise;
      }
      if (sessionWorker) {
        const id = ++sessionWriteId;
        const name = projectName.value.trim();
        const dirty = state.dirty; // an undrawn new project restores without the "unsaved changes" prompts
        const meta = serializeProjectMeta();
        // Copy the current pixel buffers so edits made while the Worker is
        // encoding cannot change what gets written; transfer the copies so
        // the hand-off itself is zero-copy.
        const frames = state.frames.map(function (cels) {
          return cels.map(function (cel) { return cel.slice(); });
        });
        const transfer = [];
        frames.forEach(function (cels) {
          cels.forEach(function (buf) { transfer.push(buf.buffer); });
        });
        const done = new Promise(function (resolve) { sessionWriteResolve = resolve; });
        sessionWriteInFlight = true;
        sessionWriteDone = done;
        sessionPending = false;
        try {
          sessionWorker.postMessage({
            id: id,
            url: window.location.origin + "/api/files/write",
            project: project,
            path: SESSION_FILE,
            name: name,
            dirty: dirty,
            proj: meta,
            frames: frames
          }, transfer);
        } catch (err) {
          sessionWriteInFlight = false;
          sessionWriteResolve = null;
          sessionWriteDone = null;
          sessionPending = true;
          scheduleSessionFlush(6000);
          return Promise.resolve(false);
        }
        return done;
      }
      const payload = JSON.stringify({
        name: projectName.value.trim(),
        dirty: state.dirty,
        proj: serializeProject(),
      });
      sessionPending = false;
      return writeProjectFile(project, SESSION_FILE, payload)
        .then(function () { sessionStored = true; return true; })
        .catch(function () { sessionPending = true; return false; });
    }
    clearSessionSnapshot();
    return Promise.resolve(true);
  }

  function restoreSession() {
    const project = studioProject();
    if (!project) return Promise.resolve(false);
    return readProjectFile(project, SESSION_FILE)
      .then(function (content) {
        if (!content) return false;
        let sess = null;
        try { sess = JSON.parse(content); } catch (err) { return false; }
        if (!sess || !sess.proj || !sess.proj.frames) return false;
        return loadProjectData(sess.proj, typeof sess.name === "string" ? sess.name : "", true).then(function (ok) {
          if (!ok) return false;
          // A snapshot whose canvas had never been saved restores as "needs
          // keeping", not as unsaved edits — no confirm prompts for an empty
          // canvas. Snapshots predating the flag were only ever written for
          // a changed canvas, so a missing `dirty` counts as true.
          if (typeof sess.dirty === "boolean" ? sess.dirty : true) {
            state.dirty = true;
          } else {
            state.sessionWanted = true;
          }
          sessionStored = true;
          sessionPending = false;
          return true;
        });
      })
      .catch(function () { return false; });
  }

  // Safety-net snapshot while drawing continuously; normal edits flush after
  // a short idle pause instead of on a fixed 4 s cycle.
  setInterval(function () { if (sessionPending) flushSession(true); }, 10000);
  window.addEventListener("beforeunload", function () { flushSession(true); flushPrefs(true); clearToolStatus(); });
  window.addEventListener("pagehide", function () { flushPrefs(true); clearToolStatus(); });

  // Called by the studio, right before it swaps this frame out (project
  // close, docs tab switch). postMessage would be queued until after the
  // parent had already dropped its project path, so it is a plain function
  // call across the frame boundary — same origin, wrapped by the caller.
  window.tmgFlushProjectState = function () {
    const jobs = [];
    try { jobs.push(flushSession(true)); } catch (err) { jobs.push(Promise.resolve(false)); }
    try { jobs.push(flushPrefs(true)); } catch (err) {}
    return Promise.all(jobs).then(function () { return true; });
  };

  // ==================== PROJECT PREFS (tool / colour / brush) ==============
  // Tool choices belong to the project too: which tool is in hand, the last
  // colour, the brush size, the select-tool options and the pixel project
  // that was open. They go in the project's own .pixel-prefs.json beside the
  // session snapshot — browser storage is still not used — so a project
  // reopens the way it was left, and a project without the file starts on
  // defaults (nothing carried over from the previous project).
  const PREFS_FILE = ".pixel-prefs.json";
  const PREFS_TOOLS = ["pencil", "eraser", "eyedropper", "select", "pselect"];
  let prefsLastJson = "";
  let rememberedPixelProject = "";

  function collectPrefs() {
    return {
      tool: state.tool,
      lastPaintTool: state.lastPaintTool,
      color: { r: state.color.r, g: state.color.g, b: state.color.b },
      brushSize: state.brushSize,
      subtractSelect: state.subtractSelect,
      scaleFromCenter: state.scaleFromCenter,
      pixelProject: projectName.value.trim(),
    };
  }

  function flushPrefs(force) {
    const project = studioProject() || cachedStudioProject;
    if (!project) return Promise.resolve(false);
    const body = collectPrefs();
    const json = JSON.stringify(body);
    if (!force && json === prefsLastJson) return Promise.resolve(true);
    prefsLastJson = json;
    body.savedAt = Date.now();
    return writeProjectFile(project, PREFS_FILE, JSON.stringify(body))
      .then(function () { return true; })
      .catch(function () { prefsLastJson = ""; return false; }); // failed: try again next tick
  }

  function restorePrefs() {
    const project = studioProject() || cachedStudioProject;
    if (!project) return Promise.resolve(false);
    return readProjectFile(project, PREFS_FILE)
      .then(function (content) {
        if (!content) return false;
        let prefs = null;
        try { prefs = JSON.parse(content); } catch (err) { return false; }
        if (!applyPrefs(prefs)) return false;
        // Already on disk as-is — don't rewrite it on the next tick.
        prefsLastJson = JSON.stringify(collectPrefs());
        return true;
      })
      .catch(function () { return false; });
  }

  // Painted over whatever the state block starts with. Colour runs first:
  // applyColor() hands the pencil back when the eraser was in hand, and the
  // saved tool has the last word on that.
  function applyPrefs(prefs) {
    if (!prefs || typeof prefs !== "object") return false;
    let applied = false;
    const c = prefs.color;
    if (c && typeof c.r === "number" && typeof c.g === "number" && typeof c.b === "number") {
      syncWheelFromRgb(c);
      applyColor(c);
      applied = true;
    }
    if (typeof prefs.brushSize === "number") {
      setBrushSize(prefs.brushSize, true);
      applied = true;
    }
    if (typeof prefs.subtractSelect === "boolean") {
      setSubtractSelect(prefs.subtractSelect);
      applied = true;
    }
    if (typeof prefs.scaleFromCenter === "boolean") {
      setScaleFromCenter(prefs.scaleFromCenter);
      applied = true;
    }
    if (PREFS_TOOLS.indexOf(prefs.tool) !== -1) {
      selectTool(prefs.tool);
      applied = true;
    }
    // After selectTool(): picking a non-eyedropper tool re-derives it, so
    // the saved pencil/eraser the eyedropper hands back to is set last.
    if (PREFS_TOOLS.indexOf(prefs.lastPaintTool) !== -1 && prefs.lastPaintTool !== "eyedropper") {
      state.lastPaintTool = prefs.lastPaintTool;
      applied = true;
    }
    if (typeof prefs.pixelProject === "string" && prefs.pixelProject) {
      rememberedPixelProject = prefs.pixelProject;
      projectName.value = prefs.pixelProject;
      refreshProjectSelect(prefs.pixelProject);
      applied = true;
    }
    return applied;
  }

  // Only writes when the tools actually moved, so the open project isn't
  // rewritten every second while the person just draws.
  setInterval(function () { flushPrefs(false); }, 1000);

  // ==================== PNG IMPORT ====================
  async function onImportClick() {
    const file = await window.TmgOpenDialog.open({ title: 'Import PNG from project', extensions: ['.png'] });
    if (file) importFile(file);
  }

  // Pads a layer buffer out to a larger canvas, keeping its pixels at the
  // top-left and filling the new area with transparent pixels.
  function padPixels(src, sw, sh, dw, dh) {
    const dst = createPixels(dw, dh);
    for (let y = 0; y < sh; y++) {
      dst.set(src.subarray(y * sw * 4, (y + 1) * sw * 4), y * dw * 4);
    }
    return dst;
  }

  // Import puts the picture on a NEW layer (above the active one) and
  // never shrinks the paper. If the image is bigger than the canvas in
  // either direction, the canvas grows to fit it (every layer of every
  // frame is padded with transparency). If it is smaller, the canvas
  // keeps its size and the image is centered on the new layer.
  function importFile(file) {
    if (!file) return;
    const layerName = (file.name || "Imported").replace(/\.[^.]*$/, "").slice(0, 24) || "Imported";

    const reader = new FileReader();
    reader.onload = function (evt) {
      const img = new Image();
      img.onload = function () {
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;
        if (iw > 2048 || ih > 2048) {
          uiMessage("Imported image is too large. Maximum size is 2048\u00d72048.");
          return;
        }
        const tmpCanvas = document.createElement("canvas");
        const tmpCtx = tmpCanvas.getContext("2d", { willReadFrequently: true });
        tmpCanvas.width = iw;
        tmpCanvas.height = ih;
        tmpCtx.drawImage(img, 0, 0);
        const imgData = tmpCtx.getImageData(0, 0, iw, ih);

        stopPlayback();
        clearSelection(); // also settles any floating selection into its layer

        const oldW = state.width, oldH = state.height;
        const newW = Math.max(oldW, iw);
        const newH = Math.max(oldH, ih);

        if (newW !== oldW || newH !== oldH) {
          state.frames = state.frames.map(function (cels) {
            return cels.map(function (cel) { return padPixels(cel, oldW, oldH, newW, newH); });
          });
          state.width = newW;
          state.height = newH;
          inputWidth.value = newW;
          inputHeight.value = newH;
          displayCanvas.width = newW;
          displayCanvas.height = newH;
          displayCanvas.style.width = newW + "px";
          displayCanvas.style.height = newH + "px";
          ctx.imageSmoothingEnabled = false;
        }

        // The picture, centered (offset is 0 on any axis that grew).
        const layerPixels = createPixels(newW, newH);
        const ox = Math.floor((newW - iw) / 2);
        const oy = Math.floor((newH - ih) / 2);
        for (let y = 0; y < ih; y++) {
          layerPixels.set(
            imgData.data.subarray(y * iw * 4, (y + 1) * iw * 4),
            ((y + oy) * newW + ox) * 4
          );
        }
        insertLayerAt(state.activeLayer + 1, layerName, function (frameIndex) {
          return frameIndex === state.currentFrame ? layerPixels : createPixels(newW, newH);
        });

        state.rotation = 0;
        centerCanvas();
        setToolStatus("tool-size", state.width + " \u00d7 " + state.height);
        updateFrameLabel();
        render();
      };
      img.onerror = function () {
        uiMessage("Couldn't read that file as a PNG image.");
      };
      img.src = evt.target.result;
    };
    reader.onerror = function () {
      uiMessage("Couldn't read that file.");
    };
    reader.readAsDataURL(file);

  }

  // ==================== PNG EXPORT ====================
  // Exports are PNG-only: every frame becomes 1.png, 2.png, ... into the
  // project's hidden .tmg-studio folder (shared save dialog).
  function exportFrames() {
    if (!state.frames.length) return;
    if (state.frames.length === 1) {
      frameToBlob(flattenFrame(state.frames[0])).then(function (blob) {
        saveViaDialog({
          title: "Export PNG",
          filename: (projectName.value.trim() || "pixel-art") + ".png",
          blob: blob,
          folder: ".tmg-studio",
        });
      });
      return;
    }
    Promise.all(
      state.frames.map(function (cels) { return frameToBlob(flattenFrame(cels)); })
    ).then(function (blobs) {
      const files = blobs.map(function (blob, i) { return { name: (i + 1) + ".png", blob: blob }; });
      saveViaDialog({
        title: "Export " + files.length + " frames as PNG",
        files: files,
        folder: ".tmg-studio",
      });
    });
  }

  // Every export goes through the shared save dialog into the open TMG
  // project. There is no download fallback: the tool only runs inside an
  // open project, and without one nothing is written.
  function saveViaDialog(opts) {
    if (!window.TmgSaveDialog || !window.TmgSaveDialog.projectPath()) {
      flashStatus("No TMG project open \u2014 open a project in TMG first.", "err");
      return;
    }
    if (typeof opts.onSaved !== "function") {
      opts.onSaved = function (savedPath) { flashStatus("Saved to " + savedPath, "ok"); };
    }
    window.TmgSaveDialog.open(opts);
  }

  // ==================== FRAMES (ANIMATION) ====================
  function updateFrameLabel() {
    if (!frameLabel) return;
    frameLabel.textContent = (state.currentFrame + 1) + "/" + state.frames.length;
    btnFramePrev.disabled = state.currentFrame <= 0;
    btnFrameNext.disabled = state.currentFrame >= state.frames.length - 1;
    btnFrameDelete.disabled = state.frames.length <= 1;
    btnFramePlay.disabled = state.frames.length <= 1;
  }

  // Switches the working buffer to a different frame and gives it a
  // fresh undo history — history isn't shared across frames.
  function goToFrame(index) {
    if (index < 0 || index >= state.frames.length) return;
    clearSelection();
    state.currentFrame = index;
    state.pixels = state.frames[index][state.activeLayer];
    resetHistory();
    updateFrameLabel();
    render();
  }

  function copyFrame() {
    stopPlayback();
    const dup = state.frames[state.currentFrame].map(function (cel) { return new Uint8Array(cel); });
    state.frames.splice(state.currentFrame + 1, 0, dup);
    touchDirty();
    goToFrame(state.currentFrame + 1);
  }

  // Inserts a brand-new blank (fully transparent) frame right after
  // the current one, leaving every other frame untouched.
  function addEmptyFrame() {
    stopPlayback();
    const blank = state.layers.map(function () { return createPixels(state.width, state.height); });
    state.frames.splice(state.currentFrame + 1, 0, blank);
    touchDirty();
    goToFrame(state.currentFrame + 1);
  }

  function deleteFrame() {
    if (state.frames.length <= 1) return;
    stopPlayback();
    state.frames.splice(state.currentFrame, 1);
    touchDirty();
    goToFrame(Math.min(state.currentFrame, state.frames.length - 1));
  }

  // ==================== ANIMATION PLAYBACK ====================
  let isPlaying = false;
  let playTimer = null;

  const PLAY_ICON = '<path d="M7 5l12 7-12 7V5z" fill="currentColor"/>';
  const PAUSE_ICON = '<rect x="6" y="5" width="4" height="14" fill="currentColor"/><rect x="14" y="5" width="4" height="14" fill="currentColor"/>';

  function getFps() {
    const v = Math.max(1, Math.min(60, parseInt(fpsInput ? fpsInput.value : "", 10) || 12));
    return v;
  }

  function advanceFrame() {
    const next = (state.currentFrame + 1) % state.frames.length;
    goToFrame(next);
  }

  function startPlayback() {
    if (isPlaying || state.frames.length <= 1) return;
    isPlaying = true;
    if (btnFramePlay) {
      btnFramePlay.classList.add("playing");
      btnFramePlay.dataset.tip = "Pause animation";
      btnFramePlay.querySelector(".icon").innerHTML = PAUSE_ICON;
    }
    playTimer = setInterval(advanceFrame, 1000 / getFps());
  }

  function stopPlayback() {
    if (!isPlaying) return;
    isPlaying = false;
    clearInterval(playTimer);
    playTimer = null;
    if (btnFramePlay) {
      btnFramePlay.classList.remove("playing");
      btnFramePlay.dataset.tip = "Play animation";
      btnFramePlay.querySelector(".icon").innerHTML = PLAY_ICON;
    }
  }

  function togglePlayback() {
    if (isPlaying) stopPlayback(); else startPlayback();
  }

  function restartPlaybackTimer() {
    if (!isPlaying) return;
    clearInterval(playTimer);
    playTimer = setInterval(advanceFrame, 1000 / getFps());
  }

  // Renders one frame's buffer onto an off-screen canvas and returns
  // it as a PNG blob (transparency intact, same as the single-frame
  // export).
  function frameToBlob(frameData) {
    return new Promise(function (resolve) {
      const tmpCanvas = document.createElement("canvas");
      tmpCanvas.width = state.width;
      tmpCanvas.height = state.height;
      const tmpCtx = tmpCanvas.getContext("2d", { willReadFrequently: true });
      const imgData = tmpCtx.createImageData(state.width, state.height);
      imgData.data.set(frameData);
      tmpCtx.putImageData(imgData, 0, 0);
      tmpCanvas.toBlob(resolve, "image/png");
    });
  }

  // ==================== KEYBOARD SHORTCUTS ====================
  function onKeyDown(e) {
    if (document.querySelector(".ui-overlay")) return;
    if (e.target.tagName === "INPUT") return;

    // File shortcuts live with the File menu.
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = (e.key || "").toLowerCase();
      if (k === "s") { e.preventDefault(); saveProject(); return; }
      if (k === "o") { e.preventDefault(); openProjectsModal(); return; }
      if (k === "e") { e.preventDefault(); exportFrames(); return; }
    }
    // Ctrl+N itself is reserved by the browser (Chrome took it in v4 and
    // pages can never get it back), so New Project runs on Ctrl+Alt+N -
    // a combination the browser always hands to the page.
    if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && (e.key || "").toLowerCase() === "n") {
      e.preventDefault();
      createNewCanvas();
      return;
    }

    if (e.ctrlKey && (e.key === "z" || e.key === "Z")) {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    } else if (e.ctrlKey && (e.key === "y" || e.key === "Y")) {
      e.preventDefault();
      redo();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === "p" || e.key === "P") selectTool("pencil");
      else if (e.key === "e" || e.key === "E") selectTool("eraser");
      else if (e.key === "i" || e.key === "I") selectTool("eyedropper");
      else if (e.key === "s" || e.key === "S") selectTool("select");
      else if (e.key === "q" || e.key === "Q") selectTool("pselect");
      else if (e.key === "h" || e.key === "H") flipContent("x");
      else if (e.key === "v" || e.key === "V") flipContent("y");
      else if (e.key === "g" || e.key === "G") toggleGrid();
      else if (e.key === "o" || e.key === "O") toggleOnionSkin();
      else if (e.key === "m" || e.key === "M") toggleMirrorX();
      else if (e.key === "n" || e.key === "N") toggleMirrorY();
      else if (e.key === "[") rotateBy(-15);
      else if (e.key === "]") rotateBy(15);
      else if (e.key === "Delete" || e.key === "Backspace") {
        if (state.selection || state.floating) {
          e.preventDefault();
          deleteSelectionContents();
        }
      } else if (e.key === "Escape") {
        if (state.selection || state.floating) {
          clearSelection();
          render();
        }
      }
    }
  }

  // ==================== TOOL SELECTION ====================
  function selectTool(tool) {
    if (tool !== "eyedropper") state.lastPaintTool = tool;
    if (tool !== "select" && tool !== "pselect" && state.floating) {
      commitFloating();
      saveState();
    }
    state.tool = tool;
    btnPencil.classList.toggle("active", tool === "pencil");
    btnEraser.classList.toggle("active", tool === "eraser");
    btnEyedropper.classList.toggle("active", tool === "eyedropper");
    btnSelect.classList.toggle("active", tool === "select");
    btnSelectPixel.classList.toggle("active", tool === "pselect");
    btnScaleCenter.classList.toggle("hidden", tool !== "select");
    btnSelectSubtract.classList.toggle("hidden", tool !== "pselect");
    canvasWrapper.style.cursor =
      tool === "eraser" ? "cell" : tool === "eyedropper" ? "copy" : "crosshair";
    render();
  }

  // ==================== BRUSH SIZE (shared: pencil + eraser) ====================
  // Only touches state while the field is being typed into — never
  // rewrites what's on screen mid-typing (that used to force the box
  // back to "1" the instant it was cleared, so the next digit typed
  // landed after it instead of replacing it, e.g. clearing to type
  // "5" produced "15"). The displayed value only gets clamped/tidied
  // once the person leaves the field.
  // Linear, so the square only ever grows as the size grows
  // (64px fills the 52px preview area).
  function updateBrushPreview() {
    const px = Math.max(2, Math.round(state.brushSize * 52 / 64));
    brushPreview.style.width = px + "px";
    brushPreview.style.height = px + "px";
  }

  function setBrushSize(v, commit) {
    const parsed = parseInt(v, 10);
    const valid = !isNaN(parsed);
    const clamped = Math.max(1, Math.min(64, valid ? parsed : state.brushSize));
    state.brushSize = clamped;
    if (commit) brushSizeNumber.value = clamped;
    brushSizeSlider.value = clamped;
    updateBrushPreview();
    renderOverlay();
  }
  brushSizeNumber.addEventListener("input", function (e) {
    const n = parseInt(e.target.value, 10);
    // Typing past the maximum snaps straight to 64 instead of showing a
    // number that is then silently shrunk when the field loses focus.
    setBrushSize(e.target.value, !isNaN(n) && n > 64);
  });
  brushSizeNumber.addEventListener("blur", function () { setBrushSize(brushSizeNumber.value, true); });

  // Dragging the slider resizes the brush live and keeps the number box in step.
  brushSizeSlider.addEventListener("input", function () { setBrushSize(brushSizeSlider.value, true); });

  // Scrub: press on the "Size" label and drag left / right.
  let sizeScrub = null;
  sizeLabel.addEventListener("pointerdown", function (e) {
    if (e.button !== 0) return;
    e.preventDefault();
    sizeScrub = { id: e.pointerId, x: e.clientX, size: state.brushSize };
    try { sizeLabel.setPointerCapture(e.pointerId); } catch (err) {}
  });
  sizeLabel.addEventListener("pointermove", function (e) {
    if (!sizeScrub || e.pointerId !== sizeScrub.id) return;
    setBrushSize(sizeScrub.size + Math.round((e.clientX - sizeScrub.x) / 3), true);
  });
  function endSizeScrub(e) { if (sizeScrub && e.pointerId === sizeScrub.id) sizeScrub = null; }
  sizeLabel.addEventListener("pointerup", endSizeScrub);
  sizeLabel.addEventListener("pointercancel", endSizeScrub);

  // Alt + drag on the canvas (pencil / eraser, mouse): resize the brush
  // right where you are drawing. Listens in the capture phase so it can
  // claim the press before the draw handler.
  let altBrushDrag = null;
  canvasWrapper.addEventListener("pointerdown", function (e) {
    if (e.button !== 0 || !e.altKey || e.pointerType === "touch") return;
    if (e.target !== displayCanvas) return;
    if (state.tool !== "pencil" && state.tool !== "eraser") return;
    e.stopPropagation(); // capture phase on the wrapper: the draw handler never sees this press
    e.preventDefault();
    altBrushDrag = { id: e.pointerId, x: e.clientX, size: state.brushSize };
    try { displayCanvas.setPointerCapture(e.pointerId); } catch (err) {}
  }, true);
  window.addEventListener("pointermove", function (e) {
    if (!altBrushDrag || e.pointerId !== altBrushDrag.id) return;
    setBrushSize(altBrushDrag.size + Math.round((e.clientX - altBrushDrag.x) / 4), true);
  });
  window.addEventListener("pointerup", function (e) {
    if (altBrushDrag && e.pointerId === altBrushDrag.id) altBrushDrag = null;
  });

  // ==================== EVENT BINDINGS ====================
  btnPencil.addEventListener("click", function () { selectTool("pencil"); });
  btnEraser.addEventListener("click", function () { selectTool("eraser"); });
  btnEyedropper.addEventListener("click", function () { selectTool("eyedropper"); });
  btnSelect.addEventListener("click", function () { selectTool("select"); });
  btnGrid.addEventListener("click", toggleGrid);
  btnOnion.addEventListener("click", toggleOnionSkin);
  btnFramePrev.addEventListener("click", function () { stopPlayback(); goToFrame(state.currentFrame - 1); });
  btnFrameNext.addEventListener("click", function () { stopPlayback(); goToFrame(state.currentFrame + 1); });
  btnFrameAdd.addEventListener("click", addEmptyFrame);
  btnFrameCopy.addEventListener("click", copyFrame);
  btnFrameDelete.addEventListener("click", deleteFrame);
  btnFramePlay.addEventListener("click", togglePlayback);
  fpsInput.addEventListener("change", function () {
    fpsInput.value = getFps();
    restartPlaybackTimer();
  });
  fpsInput.addEventListener("input", restartPlaybackTimer);
  btnScaleCenter.addEventListener("click", function () { setScaleFromCenter(!state.scaleFromCenter); });
  btnSelectSubtract.addEventListener("click", function () { setSubtractSelect(!state.subtractSelect); });
  btnSelectPixel.addEventListener("click", function () { selectTool("pselect"); });
  btnFlipX.addEventListener("click", function () { flipContent("x"); });
  btnFlipY.addEventListener("click", function () { flipContent("y"); });
  btnMirrorX.addEventListener("click", toggleMirrorX);
  btnMirrorY.addEventListener("click", toggleMirrorY);
  btnRotateLeft.addEventListener("click", function () { rotateBy(-15); });
  btnRotateRight.addEventListener("click", function () { rotateBy(15); });
  btnResetView.addEventListener("click", resetView);

  // ==================== DOCS OVERLAY ====================
  const docsOverlay = document.getElementById("docs-overlay");
  const btnDocs = document.getElementById("btn-docs");
  const btnDocsClose = document.getElementById("btn-docs-close");
  function openDocs() { docsOverlay.classList.remove("hidden"); }
  function closeDocs() { docsOverlay.classList.add("hidden"); }
  btnDocs.addEventListener("click", openDocs);
  btnDocsClose.addEventListener("click", closeDocs);
  // The help overlay closes only through its X button: a click on the
  // backdrop and the Escape key do nothing.
  btnUndo.addEventListener("click", undo);
  btnRedo.addEventListener("click", redo);
  window.addEventListener("keydown", onKeyDown);

  // ===== Keyboard bridge: keep shortcuts in the page, and hand the
  // studio's own shortcuts to TMG while embedded as an iframe
  // (keydown never crosses a frame boundary on its own). =====
  var BROWSER_KEYS = { s:1, o:1, p:1, u:1, f:1, g:1, h:1, j:1, b:1 };
  window.addEventListener("keydown", function (e) {
    var k = (e.key || "").toLowerCase();
    var ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
    // Browser-only combos (print, view source, find bar, downloads...)
    // are swallowed so every shortcut stays inside the web page.
    if (e.key === "F1") { e.preventDefault(); return; }
    if (ctrl && !e.shiftKey && BROWSER_KEYS[k]) e.preventDefault();
    // Standalone tab: nothing to forward - default keys keep working.
    if (window.parent === window) return;
    var combo = null;
    if (e.key === "F3") combo = { key: "F3" };
    else if (!ctrl && !e.shiftKey && k === "f5") combo = { key: "F5" };
    else if (ctrl && !e.shiftKey && k === "b") combo = { key: "b", ctrlKey: true };
    else if (ctrl && !e.shiftKey && k === "j") combo = { key: "j", ctrlKey: true };
    else if (ctrl && !e.shiftKey && k === "f") combo = { key: "f", ctrlKey: true };
    else if (ctrl && !e.shiftKey && k === "h") combo = { key: "h", ctrlKey: true };
    else if (ctrl && e.shiftKey && k === "b") combo = { key: "B", ctrlKey: true, shiftKey: true };
    if (!combo) return;
    e.preventDefault();
    window.parent.postMessage({ type: "tmg-shortcut", combo: combo }, window.location.origin);
  }, true);

  // ==================== CUSTOM HOVER TOOLTIP ====================
  // [data-tip] shows an instant themed bubble (same behavior as the
  // studio's own tooltips). Static `title` attributes are converted to
  // data-tip on first hover, so the native tooltip never doubles up.
  function initTooltips() {
    const tip = document.createElement("div");
    tip.className = "ui-tooltip";
    document.body.appendChild(tip);
    let current = null;

    const hide = function () {
      tip.style.display = "none";
      current = null;
    };

    const place = function (el) {
      const text = el.getAttribute("data-tip");
      if (!text || el.getClientRects().length === 0) { hide(); return; }
      tip.textContent = text;
      tip.style.display = "block";
      const r = el.getBoundingClientRect();
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      let left = Math.round(r.left + r.width / 2 - tw / 2);
      let top = Math.round(r.bottom + 6);
      if (left < 4) left = 4;
      if (left + tw > window.innerWidth - 4) left = window.innerWidth - tw - 4;
      if (top + th > window.innerHeight - 4) top = Math.round(r.top - th - 6);
      tip.style.left = left + "px";
      tip.style.top = top + "px";
    };

    document.addEventListener("mouseover", function (e) {
      const el = e.target.closest ? e.target.closest("[data-tip],[title]") : null;
      // The topbar (menu triggers, open menus, Docs) never shows a tip.
      if (el && el.closest && el.closest("#topbar")) { hide(); return; }
      if (el && !el.hasAttribute("data-tip") && el.hasAttribute("title")) {
        el.setAttribute("data-tip", el.getAttribute("title"));
        el.removeAttribute("title");
      }
      if (el) {
        current = el;
        place(el);
      } else if (current) {
        hide();
      }
    });
    document.addEventListener("mouseout", function (e) {
      if (!e.relatedTarget && current) hide();
    });
    window.addEventListener("scroll", function () { if (current) hide(); }, true);
    document.addEventListener("click", function () { if (current) hide(); }, true);
  }
  initTooltips();

  // ==================== PANEL SCROLLBARS ====================
  // A side panel only gets a scrollbar when real content sits below the
  // fold; a sub-pixel / bottom-padding overflow produces an unscrollable
  // bar, so that case is clipped instead.
  function syncPanelScroll(el) {
    if (!el) return;
    const over = el.scrollHeight - el.clientHeight;
    const real = over > 18;
    el.style.overflowY = real ? "auto" : "hidden";
    if (!real && el.scrollTop) el.scrollTop = 0;
  }
  const scrollables = [
    document.getElementById("panel"),
    document.getElementById("tools"),
  ];
  function syncAllScroll() {
    scrollables.forEach(syncPanelScroll);
  }
  scrollables.forEach(function (el) {
    if (el && window.MutationObserver) {
      new MutationObserver(syncAllScroll).observe(el, { childList: true, subtree: true });
    }
  });
  window.addEventListener("resize", syncAllScroll);
  window.addEventListener("load", syncAllScroll);
  syncAllScroll();

  // ==================== MENUBAR (File / Edit / View) ====================
  // One open menu at a time. The popup is position:fixed (set here from
  // the trigger's rect) so it can't be clipped by the topbar's
  // overflow-x scroll — that clipping is what made File dead to click.
  const menuBar = document.getElementById("menubar");
  const topbar = document.getElementById("topbar");
  const menuTriggers = Array.prototype.slice.call(menuBar.querySelectorAll(".menu-trigger"));
  let activeMenu = null;

  function closeMenus() {
    if (!activeMenu) return;
    activeMenu.pop.hidden = true;
    activeMenu.trigger.setAttribute("aria-expanded", "false");
    activeMenu = null;
  }

  function openMenu(trigger) {
    closeMenus();
    const pop = document.getElementById("menu-" + trigger.getAttribute("data-menu"));
    if (!pop) return;
    pop.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    activeMenu = { trigger: trigger, pop: pop };
    const r = trigger.getBoundingClientRect();
    pop.style.top = "0px";
    pop.style.left = "0px"; // measure from origin, then place
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    pop.style.left = Math.max(4, Math.min(r.left, window.innerWidth - w - 4)) + "px";
    const below = window.innerHeight - r.bottom;
    pop.style.top = (below >= h + 4 || below >= r.top ? r.bottom : Math.max(4, r.top - h)) + "px";
  }

  // Hover-open, exactly like the studio's menubar: pointing at a title
  // opens its menu; clicking a title does nothing at all - no background
  // change, no toggle, nothing - and leaving the bar closes it after a beat.
  var menuCloseTimer = null;
  function cancelMenuClose() { clearTimeout(menuCloseTimer); }
  function scheduleMenuClose() {
    clearTimeout(menuCloseTimer);
    menuCloseTimer = setTimeout(closeMenus, 100);
  }

  menuTriggers.forEach(function (btn) {
    btn.addEventListener("mouseenter", function () {
      cancelMenuClose();
      if (!activeMenu || activeMenu.trigger !== btn) openMenu(btn);
    });
    // Title clicks are no-ops (detail === 0 = keyboard activation, which
    // still toggles so the menus stay reachable without a mouse).
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (e.detail !== 0) return;
      if (activeMenu && activeMenu.trigger === btn) closeMenus();
      else openMenu(btn);
    });
  });

  menuBar.addEventListener("mouseenter", cancelMenuClose);
  menuBar.addEventListener("mouseleave", scheduleMenuClose);
  Array.prototype.slice.call(menuBar.querySelectorAll(".menu-pop")).forEach(function (pop) {
    pop.addEventListener("mouseenter", cancelMenuClose);
    pop.addEventListener("mouseleave", function (e) {
      var to = e.relatedTarget;
      if (to && to.closest && (to.closest("#menubar") || to.closest(".menu-pop"))) {
        cancelMenuClose();
        return;
      }
      scheduleMenuClose();
    });
  });
  // Clicking any menu entry runs it and closes the menu, studio-style.
  Array.prototype.slice.call(menuBar.querySelectorAll(".menu-pop .menu-item")).forEach(function (item) {
    item.addEventListener("click", function () { closeMenus(); });
  });

  document.addEventListener("pointerdown", function (e) {
    if (!activeMenu) return;
    if (activeMenu.pop.contains(e.target) || activeMenu.trigger.contains(e.target)) return;
    closeMenus();
  });
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && activeMenu) closeMenus();
  });
  window.addEventListener("resize", closeMenus);
  topbar.addEventListener("scroll", closeMenus);

  // Close Project closes only the pixel project inside the tool and returns
  // to the tool's own start screen; the surrounding TMG project stays open.
  function closeProjectAction() {
    clearToolStatus();
    stopPlayback();
    try { cancelDraw(); } catch (err) {}
    try { clearSelection(); } catch (err) {}
    try { clearPendingTouch(); } catch (err) {}
    try { closeProjectsModal(); } catch (err) {}
    try { flushSession(true); } catch (err) {}
    try { flushPrefs(true); } catch (err) {}
    localProjectClosed = true;
    state.dirty = false;
    state.sessionWanted = false;
    sessionPending = false;
    if (projectName) projectName.value = "";
    try { refreshProjectSelect(""); } catch (err) {}
    showStartScreen();
  }

  const FILE_ACTIONS = {
    "close": closeProjectAction,
    "save": saveProject,
    "delete": deleteCurrentProject,
    "import": onImportClick,
    "export": exportFrames,
  };
  menuBar.addEventListener("click", function (e) {
    const item = e.target.closest ? e.target.closest(".menu-item") : null;
    if (!item || !menuBar.contains(item)) return;
    closeMenus();
    const action = FILE_ACTIONS[item.getAttribute("data-act")];
    if (action) action();
  });

  displayCanvas.addEventListener("contextmenu", function (e) { e.preventDefault(); });

  // One finger draws; two fingers pan/zoom/rotate (handled above), so
  // both touch counts need the browser's own scroll/zoom suppressed.
  canvasWrapper.addEventListener("touchstart", function (e) {
    if (e.touches.length === 1 || e.touches.length === 2) e.preventDefault();
  }, { passive: false });
  canvasWrapper.addEventListener("touchmove", function (e) {
    if (e.touches.length === 1 || e.touches.length === 2) e.preventDefault();
  }, { passive: false });

  // ==================== CUSTOM DROPDOWNS ====================
  // The native <select> stays in the DOM (hidden) as the source of truth,
  // so existing code that reads .value / listens for "change" keeps working.
  // A button + a popup list drawn in the app's own style replaces it.
  function enhanceSelect(select) {
    const wrap = document.createElement("div");
    wrap.className = "cselect";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cselect-btn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    btn.dataset.tip = select.title || "";
    const text = document.createElement("span");
    text.className = "cselect-text";
    btn.appendChild(text);
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(btn);
    wrap.appendChild(select);
    select.style.display = "none";

    const nativeValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
    function syncLabel() {
      const opt = select.options[select.selectedIndex];
      text.textContent = opt ? opt.textContent : "";
    }
    // Programmatic `select.value = x` must refresh the visible label too.
    Object.defineProperty(select, "value", {
      configurable: true,
      get: function () { return nativeValue.get.call(select); },
      set: function (v) { nativeValue.set.call(select, v); syncLabel(); },
    });
    select.addEventListener("change", syncLabel);
    new MutationObserver(syncLabel).observe(select, { childList: true, subtree: true, characterData: true });
    syncLabel();

    let list = null;
    let focusIndex = -1;

    function choose(i) {
      if (i < 0 || i >= select.options.length) return;
      const changed = select.selectedIndex !== i;
      select.selectedIndex = i;
      syncLabel();
      if (changed) select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    function paintFocus() {
      if (!list) return;
      Array.prototype.forEach.call(list.children, function (li, i) {
        li.classList.toggle("focus", i === focusIndex);
        if (i === focusIndex) li.scrollIntoView({ block: "nearest" });
      });
    }
    function close() {
      if (!list) return;
      list.remove();
      list = null;
      btn.setAttribute("aria-expanded", "false");
      document.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    }
    // Scrolling inside the popup itself (or scrollIntoView on its items)
    // must not close it; scrolling anything else does.
    function onScroll(e) {
      if (list && e.target instanceof Node && list.contains(e.target)) return;
      close();
    }
    function onOutside(e) {
      if (list && !list.contains(e.target) && !btn.contains(e.target)) close();
    }
    function open(focusOption) {
      if (list) return;
      list = document.createElement("ul");
      list.className = "cselect-list";
      list.setAttribute("role", "listbox");
      Array.prototype.forEach.call(select.options, function (opt, i) {
        const li = document.createElement("li");
        li.className = "cselect-opt" + (i === select.selectedIndex ? " selected" : "");
        li.setAttribute("role", "option");
        li.textContent = opt.textContent;
        li.addEventListener("pointerdown", function (e) { e.preventDefault(); });
        li.addEventListener("click", function () { choose(i); close(); btn.focus(); });
        list.appendChild(li);
      });
      document.body.appendChild(list);
      const r = btn.getBoundingClientRect();
      list.style.minWidth = r.width + "px";
      const lh = list.offsetHeight;
      const below = window.innerHeight - r.bottom;
      list.style.left = r.left + "px";
      list.style.top = (below >= lh + 6 || below >= r.top ? r.bottom + 2 : r.top - lh - 2) + "px";
      focusIndex = select.selectedIndex;
      if (focusOption) paintFocus();
      btn.setAttribute("aria-expanded", "true");
      document.addEventListener("pointerdown", onOutside, true);
      window.addEventListener("resize", close);
      window.addEventListener("scroll", onScroll, true);
    }

    btn.addEventListener("click", function () { if (list) close(); else open(false); });
    btn.addEventListener("keydown", function (e) {
      const n = select.options.length;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!list) { open(true); return; }
        focusIndex = Math.max(0, Math.min(n - 1, focusIndex + (e.key === "ArrowDown" ? 1 : -1)));
        paintFocus();
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (list) { choose(focusIndex); close(); } else open(true);
      } else if (e.key === "Escape" && list) {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === "Tab") {
        close();
      }
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll("select"), enhanceSelect);

  // ==================== INIT ====================
  updateBrushPreview();
  syncWheelFromRgb(state.color);
  colorSwatch.style.background = rgbToHex(state.color.r, state.color.g, state.color.b);
  setupCanvas();
  refreshProjectSelect();
  // Restore comes from the project's own .pixel-session.json now, so it is
  // async: the landing screen shows when there is nothing to bring back.
  // Session first (it carries the canvas), prefs second — tool, colour and
  // brush are changed without dirtying the canvas, so they are usually the
  // fresher pair.
  restoreSession()
    .then(function (restored) {
      return restorePrefs().then(function () { return restored; });
    })
    .then(function (restored) {
      if (restored) return;
      // Nothing unsaved to rebuild: reopen the pixel project that was open
      // last time, otherwise land on the start screen.
      const reopen = rememberedPixelProject && studioProject()
        ? loadProject(rememberedPixelProject)
        : Promise.resolve(false);
      return reopen.then(function (loaded) {
        if (!loaded) showStartScreen();
        if (!studioProject()) {
          flashStatus("No TMG project open \u2014 open a project in TMG first.", "err");
        }
      });
    });

  // Keeps the overlay canvas's own raster matched to the workspace's
  // actual on-screen size (window resizes, mobile orientation changes,
  // and the toolbar's animated collapse/expand all resize it).
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      resizeOverlayCanvas();
      renderOverlay();
    }).observe(canvasWrapper);
  }

  window.addEventListener("resize", function () {
    // Keep the canvas roughly centered as the workspace is resized,
    // e.g. rotating a phone or resizing the browser window.
    centerCanvas();
    applyTransform();
  });
})();
