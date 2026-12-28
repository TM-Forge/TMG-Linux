/**
 * TEMF — Time Engine Mini Fast Runtime
 * 
 * Copyright (C) 2026 Time And Time Studio
 * 
 * 
 * Date: 20/09/2026
 *
 * Rendering: rect + image draw calls, transform (rotation, scale) and alpha
 * for both. Textures are cached by path (LRU-evicted) and uploaded via
 * createImageBitmap + copyExternalImageToTexture (no CPU canvas readback).
 * Rect and image data live in per-frame-reused GPU storage buffers (no
 * uniform-buffer size ceiling) and are drawn with instancing (6 verts,
 * N instances) instead of one draw call per object.
 * Draw order matches call order: consecutive same-type/same-texture items
 * are batched into a single draw call, but the batch flushes whenever the
 * type or texture changes, so later rect()/image() calls always render on
 * top of earlier ones — different textures are never batched together.
 */

'use strict';

const TEMF = {
  _started: false,
  _canvas: null,
  _device: null,
  _context: null,
  _canvasFormat: null,
  _fps: 60,
  _accumulator: 0,
  _lastTime: 0,
  _step: 0,
  _game: null,
  _fullscreenCallback: null,
  _rectPipeline: null,
  _rectUniformBuffer: null,
  _rectBindGroup: null,
  _canvasSizeBuffer: null,
  _imagePipeline: null,
  _imageBindGroupLayout: null,
  _imageSampler: null,
  _drawList: [],
  _rectMax: 1024,
  _imageMax: 1024,
  _rectScratch: null,
  _imageScratch: null,
  _textureCache: new Map(),
  _textureCacheMax: 64,
  _pendingImageDraws: [],
  _imageElements: new Map(),
  _keyPressed: new Set(),
  _mouseX: 0,
  _mouseY: 0,
  _mouseButtons: new Map(),
  _touchMax: 4,
  _touchSlots: [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ],
  _touchPointerToSlot: new Map(), // native pointerId -> slot index (0-3)
  _audioContext: null,
  _audioInitialized: false,
  _audioCache: new Map(),
  _audioUsage: new Map(),
  _sfxNodes: [],
  _bgmSource: null,
  _bgmGain: null,
  _sfxGain: null,
  _masterGain: null,
  _audioVolume: 1,
  _audioSfxVolume: 1,
  _audioBgmVolume: 1,
  _audioMuted: false,
  _audioMutedSfx: false,
  _audioMutedBgm: false,
  _bgmWasPlaying: false,
  _preloadDone: false,
  _tabSwitched: false,
  _lastDrawCalls: 0,
  _perf: {
    windowStart: 0,
    lastFrameAt: 0,
    frames: 0,
    frameMsSum: 0,
    frameDeltas: [],
    busyMs: 0,
    updateMs: 0,
    drawMs: 0,
    renderMs: 0,
    peakUpdateMs: 0,
    peakDrawMs: 0,
    peakRenderMs: 0,
  },
};

// ============================================================
// Utilities
// ============================================================

function _parseColor(color) {
  if (!color || typeof color !== 'string') {
    throw new Error(`_parseColor: invalid color value ${JSON.stringify(color)} (expected a hex string like "#rrggbb")`);
  }
  const hex = color.trim();
  const m8 = hex.match(/^#?([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/);
  if (m8) {
    return [
      parseInt(m8[1], 16) / 255,
      parseInt(m8[2], 16) / 255,
      parseInt(m8[3], 16) / 255,
      1,
    ];
  }
  const m16 = hex.match(/^#?([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/);
  if (m16) {
    return [
      parseInt(m16[1], 16) / 255,
      parseInt(m16[2], 16) / 255,
      parseInt(m16[3], 16) / 255,
      parseInt(m16[4], 16) / 255,
    ];
  }
  throw new Error(`_parseColor: invalid color format "${color}" (expected "#rrggbb" or "#rrggbbaa")`);
}

function _getBasePath() {
  if (typeof document !== 'undefined') {
    const scripts = document.querySelectorAll('script[src]');
    for (let i = 0; i < scripts.length; i++) {
      const src = scripts[i].src;
      const idx = src.lastIndexOf('/');
      if (idx !== -1) {
        return src.substring(0, idx + 1);
      }
    }
  }
  return '';
}

// ============================================================
// Rendering: texture loading & caching
// ============================================================

async function _loadImage(path) {
  if (TEMF._imageElements.has(path)) {
    return TEMF._imageElements.get(path);
  }

  const base = _getBasePath();
  const url = base + path;

  const img = new Image();
  img.src = url;

  return new Promise((resolve, reject) => {
    img.onload = () => {
      TEMF._imageElements.set(path, img);
      resolve(img);
    };
    img.onerror = () => reject(new Error('Failed to load image: ' + path));
  });
}

async function _createTexture(device, img, linear) {
  const width = img.width;
  const height = img.height;
  const mipLevelCount = linear ? 1 + Math.floor(Math.log2(Math.max(width, height))) : 1;

  const texture = device.createTexture({
    size: [width, height, 1],
    mipLevelCount,
    format: 'rgba8unorm',
    usage:
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.RENDER_ATTACHMENT,
  });

  // createImageBitmap + copyExternalImageToTexture: decodes and uploads via
  // the GPU/compositor path, avoiding a 2D canvas + getImageData CPU readback.
  // For the font atlas, fill the mip chain with high-quality bitmap resizes
  // so small UI text stays smooth rather than pixelated.
  for (let level = 0; level < mipLevelCount; level++) {
    const lw = Math.max(1, width >> level);
    const lh = Math.max(1, height >> level);
    const bitmap = await createImageBitmap(img, {
      imageOrientation: 'none',
      resizeWidth: lw,
      resizeHeight: lh,
      resizeQuality: 'high',
    });
    try {
      device.queue.copyExternalImageToTexture(
        { source: bitmap },
        { texture: texture, mipLevel: level },
        [lw, lh]
      );
    } finally {
      bitmap.close();
    }
  }

  return texture;
}

function _evictTextureCache() {
  if (TEMF._textureCache.size <= TEMF._textureCacheMax) return;

  let oldestKey = null;
  let oldestTime = Infinity;
  for (const [key, entry] of TEMF._textureCache) {
    if (entry.lastUsed !== undefined && entry.lastUsed < oldestTime) {
      oldestTime = entry.lastUsed;
      oldestKey = key;
    }
  }

  if (oldestKey) {
    const entry = TEMF._textureCache.get(oldestKey);
    if (entry.texture) {
      entry.texture.destroy();
      if (TEMF._imageBindGroups) {
        TEMF._imageBindGroups.delete(entry.texture);
      }
    }
    TEMF._textureCache.delete(oldestKey);
  }
}

function _getOrCreateTexture(path) {
  if (!TEMF._device) return null;

  if (TEMF._textureCache.has(path)) {
    const entry = TEMF._textureCache.get(path);
    entry.lastUsed = performance.now();
    if (entry.status === 'loaded') {
      return entry;
    }
    return null;
  }

  _evictTextureCache();

  const entry = { status: 'pending' };
  TEMF._textureCache.set(path, entry);

  let loadedWidth = 0, loadedHeight = 0;
  _loadImage(path)
    .then((img) => {
      loadedWidth = img.width;
      loadedHeight = img.height;
      return _createTexture(TEMF._device, img, !!path && path.endsWith('_font/kanit.png'));
    })
    .then((texture) => {
      entry.status = 'loaded';
      entry.texture = texture;
      entry.width = loadedWidth;
      entry.height = loadedHeight;
      entry.lastUsed = performance.now();
      if (path === '_font/kanit.png') TEMF._fontTexture = texture;
      // No need to replay _pendingImageDraws here: the game loop calls the
      // game's draw() again every tick, so the next _draw() call will simply
      // find this texture 'loaded' and draw it in its correct call order.
      TEMF._pendingImageDraws = TEMF._pendingImageDraws.filter(d => d.path !== path);
    })
    .catch((err) => {
      entry.status = 'error';
      entry.error = err.message;
      console.error(err.message);
      TEMF._pendingImageDraws = TEMF._pendingImageDraws.filter(d => d.path !== path);
    });

  return null;
}

// ============================================================
// Rendering: WebGPU setup & pipelines
// ============================================================

function _resize() {
  if (!TEMF._canvas || !TEMF._context) return;

  const dpr = window.devicePixelRatio || 1;
  const width = TEMF._canvas.clientWidth * dpr;
  const height = TEMF._canvas.clientHeight * dpr;

  if (TEMF._canvas.width !== width || TEMF._canvas.height !== height) {
    TEMF._canvas.width = width;
    TEMF._canvas.height = height;
  }
}

function _createRenderer() {
  const device = TEMF._device;
  const format = TEMF._canvasFormat;
  const max = TEMF._rectMax;

  // Rectangle pipeline
  const rectShaderCode = `
    struct RectData {
      x: f32, y: f32, w: f32, h: f32,
      r: f32, g: f32, b: f32, a: f32,
      rotation: f32, scale: f32, pad0: f32, pad1: f32,
    };
    @group(0) @binding(0) var<storage, read> rectData: array<RectData>;
    @group(0) @binding(1) var<uniform> canvasSize: vec2f;
    struct VSOut {
      @builtin(position) position: vec4f,
      @location(0) color: vec4f,
    };
    @vertex
    fn vs(@builtin(vertex_index) cornerIdx: u32, @builtin(instance_index) rectIdx: u32) -> VSOut {
      let item = rectData[rectIdx];
      let x = item.x;
      let y = item.y;
      let w = item.w;
      let h = item.h;
      let r = item.r;
      let g = item.g;
      let b = item.b;
      let a = item.a;
      let rotation = item.rotation;
      let scale = item.scale;
      var pos: vec2f;
      if (cornerIdx == 0u) {
        pos = vec2f(x, y);
      } else if (cornerIdx == 1u) {
        pos = vec2f(x + w, y);
      } else if (cornerIdx == 2u) {
        pos = vec2f(x, y + h);
      } else if (cornerIdx == 3u) {
        pos = vec2f(x + w, y);
      } else if (cornerIdx == 4u) {
        pos = vec2f(x + w, y + h);
      } else {
        pos = vec2f(x, y + h);
      }
      let cx = x + w * 0.5;
      let cy = y + h * 0.5;
      pos = pos - vec2f(cx, cy);
      pos = pos * scale;
      let rad = rotation * 3.14159265 / 180.0;
      let cos_r = cos(rad);
      let sin_r = sin(rad);
      pos = vec2f(pos.x * cos_r - pos.y * sin_r, pos.x * sin_r + pos.y * cos_r);
      pos = pos + vec2f(cx, cy);
      let clipPos = vec2f(
        (pos.x / canvasSize.x) * 2.0 - 1.0,
        1.0 - (pos.y / canvasSize.y) * 2.0
      );
      return VSOut(vec4f(clipPos, 0.0, 1.0), vec4f(r, g, b, a));
    }
    @fragment
    fn fs(input: VSOut) -> @location(0) vec4f {
      return input.color;
    }
  `;

  const rectPipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {
      module: device.createShaderModule({ code: rectShaderCode }),
      entryPoint: 'vs',
      buffers: [],
    },
    fragment: {
      module: device.createShaderModule({ code: rectShaderCode }),
      entryPoint: 'fs',
      targets: [{
        format: format,
        blend: {
          color: {
            srcFactor: 'src-alpha',
            dstFactor: 'one-minus-src-alpha',
            operation: 'add',
          },
          alpha: {
            srcFactor: 'one',
            dstFactor: 'one-minus-src-alpha',
            operation: 'add',
          },
        },
      }],
    },
    primitive: {
      topology: 'triangle-list',
      cullMode: 'none',
    },
  });

  const rectBufferSize = max * 12 * 4; // max rects * 12 floats * 4 bytes (storage buffer, no 64KB uniform ceiling)
  const uniformBuffer = device.createBuffer({
    size: rectBufferSize,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  TEMF._rectScratch = new Float32Array(max * 12);

  const rectBindGroupLayout = rectPipeline.getBindGroupLayout(0);
  const canvasSizeBuffer = device.createBuffer({
    size: 8,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const rectBindGroup = device.createBindGroup({
    layout: rectBindGroupLayout,
    entries: [{
      binding: 0,
      resource: { buffer: uniformBuffer },
    }, {
      binding: 1,
      resource: { buffer: canvasSizeBuffer },
    }],
  });

  TEMF._rectPipeline = rectPipeline;
  TEMF._rectUniformBuffer = uniformBuffer;
  TEMF._rectBindGroup = rectBindGroup;
  TEMF._canvasSizeBuffer = canvasSizeBuffer;

  // Image pipeline
  const imageShaderCode = `
    struct ImageUniforms {
      x: f32,
      y: f32,
      w: f32,
      h: f32,
      u0: f32,
      v0: f32,
      u1: f32,
      v1: f32,
      rotation: f32,
      scale: f32,
      alpha: f32,
      padding: f32,
      r: f32,
      g: f32,
      b: f32,
      ca: f32,
    };
    @group(0) @binding(0) var<uniform> canvasSize: vec2f;
    @group(0) @binding(1) var<storage, read> imageData: array<ImageUniforms>;
    @group(0) @binding(2) var mySampler: sampler;
    @group(0) @binding(3) var myTexture: texture_2d<f32>;
    struct VSOut {
      @builtin(position) position: vec4f,
      @location(0) uv: vec2f,
      @location(1) alpha: f32,
      @location(2) color: vec4f,
    };
    @vertex
    fn vs(@builtin(vertex_index) vertIdx: u32, @builtin(instance_index) imgIdx: u32) -> VSOut {
      let base = imageData[imgIdx];
      let x0 = base.x;
      let y0 = base.y;
      let x1 = base.x + base.w;
      let y1 = base.y + base.h;
      var pos: vec2f;
      var uv: vec2f;
      if (vertIdx == 0u) {
        pos = vec2f(x0, y0); uv = vec2f(base.u0, base.v0);
      } else if (vertIdx == 1u) {
        pos = vec2f(x1, y0); uv = vec2f(base.u1, base.v0);
      } else if (vertIdx == 2u) {
        pos = vec2f(x0, y1); uv = vec2f(base.u0, base.v1);
      } else if (vertIdx == 3u) {
        pos = vec2f(x0, y1); uv = vec2f(base.u0, base.v1);
      } else if (vertIdx == 4u) {
        pos = vec2f(x1, y0); uv = vec2f(base.u1, base.v0);
      } else {
        pos = vec2f(x1, y1); uv = vec2f(base.u1, base.v1);
      }
      let cx = base.x + base.w * 0.5;
      let cy = base.y + base.h * 0.5;
      pos = pos - vec2f(cx, cy);
      pos = pos * base.scale;
      let rad = base.rotation * 3.14159265 / 180.0;
      let cos_r = cos(rad);
      let sin_r = sin(rad);
      pos = vec2f(pos.x * cos_r - pos.y * sin_r, pos.x * sin_r + pos.y * cos_r);
      pos = pos + vec2f(cx, cy);
      let clipPos = vec2f(
        (pos.x / canvasSize.x) * 2.0 - 1.0,
        1.0 - (pos.y / canvasSize.y) * 2.0
      );
      return VSOut(vec4f(clipPos, 0.0, 1.0), uv, base.alpha, vec4f(base.r, base.g, base.b, base.ca));
    }
    @fragment
    fn fs(input: VSOut) -> @location(0) vec4f {
      let texColor = textureSample(myTexture, mySampler, input.uv);
      return vec4f(texColor.rgb * input.color.rgb, texColor.a * input.alpha * input.color.a);
    }
  `;

  const imagePipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {
      module: device.createShaderModule({ code: imageShaderCode }),
      entryPoint: 'vs',
      buffers: [],
    },
    fragment: {
      module: device.createShaderModule({ code: imageShaderCode }),
      entryPoint: 'fs',
      targets: [{
        format: format,
        blend: {
          color: {
            srcFactor: 'src-alpha',
            dstFactor: 'one-minus-src-alpha',
            operation: 'add',
          },
          alpha: {
            srcFactor: 'one',
            dstFactor: 'one-minus-src-alpha',
            operation: 'add',
          },
        },
      }],
    },
    primitive: {
      topology: 'triangle-list',
    },
  });

  const imageMax = TEMF._imageMax;
  const imageUniformBuffer = device.createBuffer({
    size: imageMax * 16 * 4, // 16 floats/item (64-byte stride); storage buffer, no 64KB ceiling
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  TEMF._imageScratch = new Float32Array(imageMax * 16);

  const imageBindGroupLayout = imagePipeline.getBindGroupLayout(0);

  const sampler = device.createSampler({
    magFilter: 'nearest',
    minFilter: 'nearest',
  });
  const fontSampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
  });

  TEMF._imagePipeline = imagePipeline;
  TEMF._imageBindGroupLayout = imageBindGroupLayout;
  TEMF._imageUniformBuffer = imageUniformBuffer;
  TEMF._imageSampler = sampler;
  TEMF._fontSampler = fontSampler;
  TEMF._fontTexture = null;
  TEMF._imageBindGroups = new Map();
}

async function initWebGPU() {
  if (!navigator.gpu) {
    throw new Error('WebGPU is not supported by this browser. Please use a browser with WebGPU support.');
  }

  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    const isFileProtocol = location.protocol === 'file:';
    if (isFileProtocol) {
      throw new Error('WebGPU requires a local server. Run: npx serve . or python -m http.server');
    }
    throw new Error('WebGPU: Failed to request adapter. Check browser compatibility and permissions.');
  }

  TEMF._device = await adapter.requestDevice();
  if (!TEMF._device) {
    throw new Error('WebGPU: Failed to request device.');
  }
  TEMF._gpuBackend = 'webgpu';
  try {
    const info = adapter.info || (typeof adapter.requestAdapterInfo === 'function' ? await adapter.requestAdapterInfo() : null);
    TEMF._gpuRenderer = info
      ? [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' ')
      : 'WebGPU';
    if (!TEMF._gpuRenderer) TEMF._gpuRenderer = 'WebGPU';
  } catch (e) { TEMF._gpuRenderer = 'WebGPU'; }

  TEMF._canvas = document.getElementById('game');
  if (!TEMF._canvas) {
    throw new Error('Canvas #game not found in DOM.');
  }

  TEMF._context = TEMF._canvas.getContext('webgpu');
  if (!TEMF._context) {
    throw new Error('WebGPU: Failed to get canvas context.');
  }

  TEMF._canvasFormat = navigator.gpu.getPreferredCanvasFormat();
  TEMF._context.configure({
    device: TEMF._device,
    format: TEMF._canvasFormat,
    alphaMode: 'premultiplied',
  });

  _resize();
  _createRenderer();
}

function resizeCanvas() {
  if (TEMF._canvas && TEMF._context) {
    _resize();
  }
}

// ============================================================
// Rendering: draw API (rect/image) & per-frame draw calls
// ============================================================

function _rect(x, y, width, height, color, rotation, scale, alpha) {
  if (TEMF._drawList.length >= TEMF._rectMax) return;

  const [r, g, b, a] = _parseColor(color);
  const optRotation = (typeof rotation === 'number') ? rotation : 0;
  const optScale = (typeof scale === 'number') ? scale : 1;
  const optAlpha = (alpha !== undefined && alpha !== null) ? alpha : a;
  TEMF._drawList.push({
    type: 'rect',
    x, y, width, height, r, g, b, a: optAlpha,
    rotation: optRotation,
    scale: optScale,
  });
}

function _image(path, x, y, rotation, scale, alpha, cropX, cropY, cropEndX, cropEndY) {
  const optRotation = (typeof rotation === 'number') ? rotation : 0;
  const optScale = (typeof scale === 'number') ? scale : 1;
  const optAlpha = (alpha !== undefined && alpha !== null) ? alpha : 1;
  const optCropX = (typeof cropX === 'number') ? cropX : 0;
  const optCropY = (typeof cropY === 'number') ? cropY : 0;
  const optCropEndX = (typeof cropEndX === 'number') ? cropEndX : 0;
  const optCropEndY = (typeof cropEndY === 'number') ? cropEndY : 0;

  const img = TEMF._imageElements.get(path);
  const texW = img ? img.width : 0;
  const texH = img ? img.height : 0;

  let u0 = 0, v0 = 0, u1 = 1, v1 = 1;
  if (img && texW > 0 && texH > 0) {
    const endX = optCropEndX > 0 ? optCropEndX : texW;
    const endY = optCropEndY > 0 ? optCropEndY : texH;
    u0 = optCropX / texW;
    v0 = optCropY / texH;
    u1 = endX / texW;
    v1 = endY / texH;
  }

  if (TEMF._drawList.length >= TEMF._rectMax) return;

  TEMF._drawList.push({
    type: 'image',
    path: path,
    x: x,
    y: y,
    width: texW,
    height: texH,
    u0: u0,
    v0: v0,
    u1: u1,
    v1: v1,
    alpha: optAlpha,
    rotation: optRotation,
    scale: optScale,
    color: [1, 1, 1, 1],
  });
}


let _fontWarned = false;

async function _loadFont() {
  if (TEMF._font) return TEMF._font;
  try {
    const mod = await import('./_font/kanit.js');
    if (!mod || !mod.TEMF_FONT) throw new Error('invalid font table');
    TEMF._font = mod.TEMF_FONT;
    _loadImage('_font/kanit.png').then((img) => {
      TEMF._imageElements.set('_font/kanit.png', img);
      _getOrCreateTexture('_font/kanit.png');
    }).catch((err) => console.warn('TEMF font atlas unavailable:', err.message));
    return TEMF._font;
  } catch (err) {
    console.warn('TEMF font data unavailable; run tools/bake_font.py:', err.message);
    return null;
  }
}

function _fontGroups(text) {
  const chars = Array.from(text);
  const out = [];
  let i = 0;
  while (i < chars.length) {
    let found = null;
    for (let len = Math.min(3, chars.length - i); len >= 1; len--) {
      const key = chars.slice(i, i + len).join('');
      if (TEMF._font.groups[key]) {
        found = { key, len };
        break;
      }
    }
    if (found) {
      out.push(found);
      i += found.len;
    } else {
      out.push({ key: chars[i], len: 1 });
      if (!_fontWarned) {
        _fontWarned = true;
        console.warn('TEMF font has no glyph for character:', chars[i]);
      }
      i++;
    }
  }
  return out;
}

function _measureLine(line, scale) {
  const f = TEMF._font;
  let width = 0;
  for (const { key, len } of _fontGroups(line)) {
    const run = f.groups[key];
    if (run) {
      for (const entry of run) width += entry[1] * scale;
    } else {
      width += f.size * 0.6 * scale;
      void len;
    }
  }
  return width;
}

function _text(str, x, y, size, color) {
  const f = TEMF._font;
  if (!f) return;
  const value = String(str == null ? '' : str);
  const fontSize = (typeof size === 'number' && size > 0) ? size : 16;
  const scale = fontSize / f.size;
  const rgba = _parseColor(color || '#ffffff');
  const lines = value.split('\n');
  let baselineY = y + f.baseline * scale;
  const atlasW = f.atlasWidth, atlasH = f.atlasHeight;
  for (const line of lines) {
    let penX = x;
    for (const { key, len } of _fontGroups(line)) {
      let run = f.groups[key];
      if (!run) {
        const ch = Array.from(line).slice(0, len).join('');
        run = f.groups[ch] || [];
      }
      for (const [gid, adv, xoff, yoff] of run) {
        const glyph = f.glyphs[String(gid)];
        if (glyph) {
          const [gx, gy, gw, gh, left, top] = glyph;
          if (gw > 0 && gh > 0 && TEMF._drawList.length < TEMF._rectMax) {
            TEMF._drawList.push({
              type: 'image',
              path: '_font/kanit.png',
              x: penX + (xoff + left) * scale,
              y: baselineY - (yoff + top) * scale,
              width: gw * scale,
              height: gh * scale,
              u0: gx / atlasW,
              v0: gy / atlasH,
              u1: (gx + gw) / atlasW,
              v1: (gy + gh) / atlasH,
              alpha: 1,
              rotation: 0,
              scale: 1,
              color: [rgba[0], rgba[1], rgba[2], rgba[3]],
            });
          }
        }
        penX += adv * scale;
      }
    }
    baselineY += f.lineHeight * scale;
  }
}

function text(str, x, y, size, color) {
  _text(str, x, y, size, color);
}

function textWidth(str, size) {
  const f = TEMF._font;
  if (!f) return 0;
  const fontSize = (typeof size === 'number' && size > 0) ? size : 16;
  const scale = fontSize / f.size;
  let maxWidth = 0;
  for (const line of String(str == null ? '' : str).split('\n')) {
    maxWidth = Math.max(maxWidth, _measureLine(line, scale));
  }
  return maxWidth;
}

function _getOrCreateImageBindGroup(texture) {
  if (!texture) return null;

  if (TEMF._imageBindGroups.has(texture)) {
    return TEMF._imageBindGroups.get(texture);
  }

  const bindGroup = TEMF._device.createBindGroup({
    layout: TEMF._imageBindGroupLayout,
    entries: [
      {
        binding: 0,
        resource: { buffer: TEMF._canvasSizeBuffer },
      },
      {
        binding: 1,
        resource: { buffer: TEMF._imageUniformBuffer },
      },
      {
        binding: 2,
        resource: texture === TEMF._fontTexture ? TEMF._fontSampler : TEMF._imageSampler,
      },
      {
        binding: 3,
        resource: texture.createView(),
      },
    ],
  });

  TEMF._imageBindGroups.set(texture, bindGroup);
  return bindGroup;
}

function _drawRects(rects, rp) {
  const device = TEMF._device;
  if (!device || rects.length === 0) return;

  const count = Math.min(rects.length, TEMF._rectMax);
  const data = TEMF._rectScratch; // reused every call/frame, no per-draw allocation
  for (let i = 0; i < count; i++) {
    const r = rects[i];
    data[i * 12 + 0] = r.x;
    data[i * 12 + 1] = r.y;
    data[i * 12 + 2] = r.width;
    data[i * 12 + 3] = r.height;
    data[i * 12 + 4] = r.r;
    data[i * 12 + 5] = r.g;
    data[i * 12 + 6] = r.b;
    data[i * 12 + 7] = r.a;
    data[i * 12 + 8] = r.rotation || 0;
    data[i * 12 + 9] = r.scale || 1;
    data[i * 12 + 10] = 0;
    data[i * 12 + 11] = 0;
  }

  device.queue.writeBuffer(
    TEMF._rectUniformBuffer,
    0,
    data.buffer,
    0,
    count * 12 * 4
  );

  const canvasSizeData = new Float32Array([TEMF._canvas.width, TEMF._canvas.height]);
  device.queue.writeBuffer(TEMF._canvasSizeBuffer, 0, canvasSizeData);

  rp.setPipeline(TEMF._rectPipeline);
  rp.setBindGroup(0, TEMF._rectBindGroup);
  rp.draw(6, count, 0, 0); // 6 verts per quad, instanced N times
}

function _drawImageBatch(texture, items, rp) {
  const device = TEMF._device;
  if (!device || !texture || items.length === 0) return;

  const bindGroup = _getOrCreateImageBindGroup(texture);
  if (!bindGroup) return;

  const count = Math.min(items.length, TEMF._imageMax);
  const uniformData = TEMF._imageScratch; // reused every call/frame, no per-draw allocation
  for (let i = 0; i < count; i++) {
    const item = items[i];
    const c = item.color || [1, 1, 1, 1];
    uniformData[i * 16 + 0] = item.x;
    uniformData[i * 16 + 1] = item.y;
    uniformData[i * 16 + 2] = item.width;
    uniformData[i * 16 + 3] = item.height;
    uniformData[i * 16 + 4] = item.u0 || 0;
    uniformData[i * 16 + 5] = item.v0 || 0;
    uniformData[i * 16 + 6] = item.u1 || 1;
    uniformData[i * 16 + 7] = item.v1 || 1;
    uniformData[i * 16 + 8] = item.rotation || 0;
    uniformData[i * 16 + 9] = item.scale || 1;
    uniformData[i * 16 + 10] = item.alpha || 1;
    uniformData[i * 16 + 11] = 0;
    uniformData[i * 16 + 12] = c[0];
    uniformData[i * 16 + 13] = c[1];
    uniformData[i * 16 + 14] = c[2];
    uniformData[i * 16 + 15] = c[3];
  }

  device.queue.writeBuffer(
    TEMF._imageUniformBuffer,
    0,
    uniformData.buffer,
    0,
    count * 64
  );

  const canvasSizeData = new Float32Array([TEMF._canvas.width, TEMF._canvas.height]);
  device.queue.writeBuffer(TEMF._canvasSizeBuffer, 0, canvasSizeData);

  rp.setPipeline(TEMF._imagePipeline);
  rp.setBindGroup(0, bindGroup);
  rp.draw(6, count, 0, 0); // 6 verts per quad, instanced N times
}

function _draw() {
  const device = TEMF._device;
  const context = TEMF._context;

  if (!device || !context) return;

  if (TEMF._drawList.length === 0) {
    const commandEncoder = device.createCommandEncoder();
    const textureView = context.getCurrentTexture().createView();
    const renderPassDescriptor = {
      colorAttachments: [{
        view: textureView,
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
    };
    const renderPass = commandEncoder.beginRenderPass(renderPassDescriptor);
    renderPass.end();
    device.queue.submit([commandEncoder.finish()]);
    TEMF._lastDrawCalls = 0;
    TEMF._drawList.length = 0;
    return;
  }

  const commandEncoder = device.createCommandEncoder();
  const textureView = context.getCurrentTexture().createView();

  const renderPassDescriptor = {
    colorAttachments: [{
      view: textureView,
      clearValue: { r: 0, g: 0, b: 0, a: 1 },
      loadOp: 'clear',
      storeOp: 'store',
    }],
  };

  const renderPass = commandEncoder.beginRenderPass(renderPassDescriptor);

  // Batch consecutive items of the same type (and, for images, the same
  // texture) into a single instanced draw call, but flush the current batch
  // the moment something different comes along. This keeps draw order
  // exactly matching call order: earlier rect()/image() calls end up below,
  // later calls end up on top, which a "draw everything of type A, then
  // everything of type B" approach cannot guarantee.
  let batchType = null;
  let batchTexture = null;
  let batch = [];
  let drawCalls = 0;

  const flushBatch = () => {
    if (batch.length === 0) return;
    if (batchType === 'rect') {
      _drawRects(batch, renderPass);
    } else if (batchType === 'image') {
      _drawImageBatch(batchTexture, batch, renderPass);
    }
    drawCalls += 1;
    batch = [];
  };

  for (let i = 0; i < TEMF._drawList.length; i++) {
    const item = TEMF._drawList[i];
    if (item.type === 'rect') {
      if (batchType !== 'rect') {
        flushBatch();
        batchType = 'rect';
      }
      batch.push(item);
    } else if (item.type === 'image') {
      const texEntry = _getOrCreateTexture(item.path);
      if (!texEntry || texEntry.status !== 'loaded') {
        if (texEntry && texEntry.status === 'pending') {
          TEMF._pendingImageDraws.push(item);
        }
        continue; // not loaded yet (or failed) — skip this frame, keep order for the rest
      }
      if (batchType !== 'image' || batchTexture !== texEntry.texture) {
        flushBatch();
        batchType = 'image';
        batchTexture = texEntry.texture;
      }
      batch.push(item);
    }
  }
  flushBatch();
  TEMF._lastDrawCalls = drawCalls;

  renderPass.end();
  device.queue.submit([commandEncoder.finish()]);

  TEMF._drawList.length = 0;
}

function _releaseAllInput() {
  TEMF._keyPressed.clear();
  for (const [, state] of TEMF._mouseButtons) {
    state.down = false;
  }
  for (const slot of TEMF._touchSlots) {
    _touchWipeSlot(slot);
  }
  TEMF._touchPointerToSlot.clear();
}

function _unlockAudio() {
  try {
    if (!TEMF._audioContext) _initAudio();
    if (TEMF._audioContext && TEMF._audioContext.state === 'suspended') {
      const resume = TEMF._audioContext.resume();
      if (resume && typeof resume.catch === 'function') resume.catch(() => {});
    }
  } catch (e) {}
}

const _KEY_ALIASES = {
  'SPACE': ' ', 'ENTER': 'enter', 'ESC': 'escape', 'CTRL': 'control',
  'SHIFT': 'shift', 'ALT': 'alt', 'META': 'meta', 'FN': 'fn',
  'CAPSLOCK': 'capslock', 'NUMLOCK': 'numlock', 'SCROLLLOCK': 'scrolllock',
  'TAB': 'tab', 'UP': 'arrowup', 'DOWN': 'arrowdown', 'LEFT': 'arrowleft',
  'RIGHT': 'arrowright', 'HOME': 'home', 'END': 'end', 'PAGEUP': 'pageup',
  'PAGEDOWN': 'pagedown', 'BACKSPACE': 'backspace', 'DELETE': 'delete',
  'INSERT': 'insert', 'CLEAR': 'clear', 'PAUSE': 'pause',
  'PRINTSCREEN': 'printscreen',
  'NUMPAD0': 'numpad0', 'NUMPAD1': 'numpad1', 'NUMPAD2': 'numpad2',
  'NUMPAD3': 'numpad3', 'NUMPAD4': 'numpad4', 'NUMPAD5': 'numpad5',
  'NUMPAD6': 'numpad6', 'NUMPAD7': 'numpad7', 'NUMPAD8': 'numpad8',
  'NUMPAD9': 'numpad9', 'NUMPADADD': 'numpadadd',
  'NUMPADSUB': 'numpadsubtract', 'NUMPADMUL': 'numpadmultiply',
  'NUMPADDIV': 'numpaddivide', 'NUMPADDEC': 'numpaddecimal',
  'NUMPADENTER': 'numpadenter', 'NUMPADEQUAL': 'numpadequal',
  'NUMPADCOMMA': 'numpadcomma', 'NUMPADPARENLEFT': 'numpadparenleft',
  'NUMPADPARENRIGHT': 'numpadparenright'
};

function _keyEventNames(e) {
  const names = [];
  if (typeof e.key === 'string') {
    const key = e.key === ' ' ? ' ' : e.key.toLowerCase();
    names.push(key);
    if (e.key.length === 1 && e.key.charCodeAt(0) > 127 && e.code) {
      if (/^Key[A-Z]$/.test(e.code)) names.push(e.code.slice(3).toLowerCase());
      else if (/^Digit[0-9]$/.test(e.code)) names.push(e.code.slice(5));
    }
  }
  if (typeof e.code === 'string') {
    names.push(e.code.toLowerCase());
    if (/^Key[A-Z]$/.test(e.code)) names.push(e.code.slice(3).toLowerCase());
    if (/^Digit[0-9]$/.test(e.code)) names.push(e.code.slice(5));
  }
  return names;
}

function _initKeyboard() {
  if (typeof window === 'undefined') return;

  const canvas = TEMF._canvas || document.getElementById('game');
  if (!canvas) return;

  canvas.tabIndex = 0;
  for (const type of ['keydown', 'keypress', 'keyup']) {
    canvas.addEventListener(type, (e) => {
      e.preventDefault();
      e.stopPropagation();
      _unlockAudio();
      const names = _keyEventNames(e);
      if (type === 'keyup') {
        for (const name of names) TEMF._keyPressed.delete(name);
      } else {
        for (const name of names) TEMF._keyPressed.add(name);
      }
    }, { passive: false });
  }
  canvas.addEventListener('blur', _releaseAllInput);
  canvas.addEventListener('pointerdown', () => {
    if (typeof canvas.focus === 'function') canvas.focus();
  });
  if (typeof canvas.focus === 'function') canvas.focus();
}

function key(key) {
  if (typeof key === 'number') {
    if (key >= 0 && key <= 9) {
      return TEMF._keyPressed.has('digit' + key) || TEMF._keyPressed.has(String(key));
    }
    return TEMF._keyPressed.has(String(key).toLowerCase());
  }
  if (typeof key !== 'string') return false;
  if (key === ' ' || key === '') return TEMF._keyPressed.has(' ');
  const upper = key.trim().toUpperCase();
  let target;
  if (key.length === 1 && /[A-Za-z0-9]/.test(key)) {
    target = key.toLowerCase();
  } else if (_KEY_ALIASES[upper]) {
    target = _KEY_ALIASES[upper];
  } else {
    target = key.trim().toLowerCase();
  }
  return TEMF._keyPressed.has(target);
}

// ============================================================
// Input: position hit-test and collision helpers
// Pure geometry returning boolean; no allocations.
// ============================================================
function hitbox(x, y, boxX, boxY, boxWidth, boxHeight) {
  if (typeof x !== 'number' || typeof y !== 'number' ||
      typeof boxX !== 'number' || typeof boxY !== 'number' ||
      typeof boxWidth !== 'number' || typeof boxHeight !== 'number') return false;
  if (!Number.isFinite(x) || !Number.isFinite(y) ||
      !Number.isFinite(boxX) || !Number.isFinite(boxY) ||
      !Number.isFinite(boxWidth) || !Number.isFinite(boxHeight)) return false;
  if (boxWidth <= 0 || boxHeight <= 0) return false;
  // Half-open [x, x+width) x [y, y+height) so touching edges do not double-hit.
  return x >= boxX && x < boxX + boxWidth && y >= boxY && y < boxY + boxHeight;
}

function checkhit(ax, ay, aw, ah, bx, by, bw, bh) {
  if (typeof ax !== 'number' || typeof ay !== 'number' ||
      typeof aw !== 'number' || typeof ah !== 'number' ||
      typeof bx !== 'number' || typeof by !== 'number' ||
      typeof bw !== 'number' || typeof bh !== 'number') return false;
  if (!Number.isFinite(ax) || !Number.isFinite(ay) ||
      !Number.isFinite(aw) || !Number.isFinite(ah) ||
      !Number.isFinite(bx) || !Number.isFinite(by) ||
      !Number.isFinite(bw) || !Number.isFinite(bh)) return false;
  if (aw <= 0 || ah <= 0 || bw <= 0 || bh <= 0) return false;
  // Touch-only edges (ax + aw === bx) are intentionally not a collision.
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

// ============================================================
// Input: mouse
// ============================================================
function _initMouse() {
  if (typeof window === 'undefined') return;

  const canvas = TEMF._canvas || document.getElementById('game');
  if (!canvas) return;

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') {
      _unlockAudio();
      if (typeof canvas.focus === 'function') canvas.focus();
      TEMF._mouseX = e.offsetX * (canvas.width / canvas.clientWidth);
      TEMF._mouseY = e.offsetY * (canvas.height / canvas.clientHeight);
      const btn = e.button.toString();
      if (!TEMF._mouseButtons.has(btn)) {
        TEMF._mouseButtons.set(btn, { down: false });
      }
      const state = TEMF._mouseButtons.get(btn);
      state.down = true;
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') {
      TEMF._mouseX = e.offsetX * (canvas.width / canvas.clientWidth);
      TEMF._mouseY = e.offsetY * (canvas.height / canvas.clientHeight);
    }
  });

  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'mouse') {
      const btn = e.button.toString();
      const state = TEMF._mouseButtons.get(btn);
      if (state) {
        state.down = false;
      }
    }
  });

  canvas.addEventListener('pointercancel', (e) => {
    if (e.pointerType === 'mouse') {
      for (const [btn, state] of TEMF._mouseButtons) {
        state.down = false;
      }
    }
  });

  canvas.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') {
      for (const [btn, state] of TEMF._mouseButtons) {
        state.down = false;
      }
    }
  });

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); }, { passive: false });
  canvas.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });
  canvas.addEventListener('dragstart', (e) => { e.preventDefault(); });
}

function _getMouseState(btn) {
  if (!TEMF._mouseButtons.has(btn)) {
    TEMF._mouseButtons.set(btn, { down: false });
  }
  return TEMF._mouseButtons.get(btn);
}

// ============================================================
// Input: touch
// ============================================================

function _touchAllocateSlot(pointerId) {
  if (TEMF._touchPointerToSlot.has(pointerId)) {
    return TEMF._touchPointerToSlot.get(pointerId);
  }
  const used = new Set(TEMF._touchPointerToSlot.values());
  for (let i = 0; i < TEMF._touchMax; i++) {
    if (!used.has(i)) {
      TEMF._touchPointerToSlot.set(pointerId, i);
      return i;
    }
  }
  return -1; // all 4 slots taken — this extra finger is ignored
}

function _touchReleaseSlot(pointerId) {
  TEMF._touchPointerToSlot.delete(pointerId);
}

function _touchWipeSlot(slot) {
  slot.x = 0;
  slot.y = 0;
}

function _initTouch() {
  if (typeof window === 'undefined') return;

  const canvas = TEMF._canvas || document.getElementById('game');
  if (!canvas) return;

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    _unlockAudio();
    if (typeof canvas.focus === 'function') canvas.focus();
    const slotIdx = _touchAllocateSlot(e.pointerId);
    if (slotIdx === -1) return; // over the cap — this finger is ignored entirely
    const slot = TEMF._touchSlots[slotIdx];
    slot.x = e.offsetX;
    slot.y = e.offsetY;
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'touch') return;
    const slotIdx = TEMF._touchPointerToSlot.get(e.pointerId);
    if (slotIdx === undefined) return;
    const slot = TEMF._touchSlots[slotIdx];
    slot.x = e.offsetX;
    slot.y = e.offsetY;
  });

  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'touch') return;
    const slotIdx = TEMF._touchPointerToSlot.get(e.pointerId);
    if (slotIdx === undefined) return;
    _touchWipeSlot(TEMF._touchSlots[slotIdx]); // discard immediately, nothing lingers for a later read
    _touchReleaseSlot(e.pointerId); // free the slot so a new finger can reuse it
  });

  canvas.addEventListener('pointercancel', (e) => {
    if (e.pointerType !== 'touch') return;
    const slotIdx = TEMF._touchPointerToSlot.get(e.pointerId);
    if (slotIdx === undefined) return;
    _touchWipeSlot(TEMF._touchSlots[slotIdx]);
    _touchReleaseSlot(e.pointerId);
  });

  canvas.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'touch') return;
    const slotIdx = TEMF._touchPointerToSlot.get(e.pointerId);
    if (slotIdx === undefined) return;
    _touchWipeSlot(TEMF._touchSlots[slotIdx]);
    _touchReleaseSlot(e.pointerId);
  });
}

// ============================================================
// ============================================================
// Input: public API objects
// ============================================================

const mouse = {
  get x() { return TEMF._mouseX; },
  get y() { return TEMF._mouseY; },
  down(btn) {
    const btnNum = (typeof btn === 'number') ? btn : 0;
    const state = _getMouseState(String(btnNum));
    return state.down;
  },
};

function _touchSlotIsActive(idx) {
  for (const mappedIdx of TEMF._touchPointerToSlot.values()) {
    if (mappedIdx === idx) return true; // a real finger is currently held at this slot
  }
  return false; // no lingering state after release — matches Godot: index only exists while pressed
}

function _getTouchSlot(id) {
  const idx = (typeof id === 'number') ? id : 0;
  if (idx < 0 || idx >= TEMF._touchMax || !Number.isInteger(idx)) {
    throw new Error(`touch: invalid finger id ${id} (must be an integer 0-${TEMF._touchMax - 1})`);
  }
  if (!_touchSlotIsActive(idx)) {
    throw new Error(`touch: no finger currently tracked at id ${idx}`);
  }
  return TEMF._touchSlots[idx];
}

const touch = {
  exists(id) {
    const idx = (typeof id === 'number') ? id : 0;
    if (idx < 0 || idx >= TEMF._touchMax || !Number.isInteger(idx)) return false;
    return _touchSlotIsActive(idx);
  },
  down(id) {
    const idx = (typeof id === 'number') ? id : 0;
    if (idx < 0 || idx >= TEMF._touchMax || !Number.isInteger(idx)) return false;
    return _touchSlotIsActive(idx);
  },
  x(id) {
    return _getTouchSlot(id).x;
  },
  y(id) {
    return _getTouchSlot(id).y;
  },
};

// ============================================================
// Audio
// ============================================================

function _initAudio() {
  if (TEMF._audioInitialized) return;
  if (typeof AudioContext === 'undefined' && typeof webkitAudioContext !== 'undefined') {
    TEMF._audioContext = new webkitAudioContext();
  } else {
    TEMF._audioContext = new (AudioContext || webkitAudioContext)();
  }
  TEMF._audioInitialized = true;

  TEMF._masterGain = TEMF._audioContext.createGain();
  TEMF._masterGain.connect(TEMF._audioContext.destination);
  TEMF._masterGain.gain.value = TEMF._audioVolume;

  TEMF._sfxGain = TEMF._audioContext.createGain();
  TEMF._sfxGain.gain.value = TEMF._audioSfxVolume;
  TEMF._sfxGain.connect(TEMF._masterGain);

  TEMF._bgmGain = TEMF._audioContext.createGain();
  TEMF._bgmGain.gain.value = TEMF._audioBgmVolume;
  TEMF._bgmGain.connect(TEMF._masterGain);
}

function _resumeAudioContext() {
  if (TEMF._audioContext && TEMF._audioContext.state === 'suspended') {
    TEMF._audioContext.resume().catch(() => {});
  }
}

async function _decodeAudioData(arrayBuffer) {
  if (!TEMF._audioContext) return null;
  try {
    return await TEMF._audioContext.decodeAudioData(arrayBuffer);
  } catch (e) {
    console.error('Failed to decode audio:', e.message);
    return null;
  }
}

async function _loadAudioBuffer(path) {
  if (TEMF._audioCache.has(path)) {
    TEMF._audioUsage.set(path, (TEMF._audioUsage.get(path) || 0) + 1);
    return TEMF._audioCache.get(path);
  }

  const base = _getBasePath();
  const url = base + path;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to load audio: ${url}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    const audioBuffer = await _decodeAudioData(arrayBuffer);
    if (audioBuffer) {
      TEMF._audioCache.set(path, audioBuffer);
      TEMF._audioUsage.set(path, 1);
    }
    return audioBuffer;
  } catch (e) {
    console.error(e.message);
    return null;
  }
}

function _playSfx(path, loop) {
  if (!TEMF._audioContext) return null;
  _resumeAudioContext();

  const audioBuffer = TEMF._audioCache.get(path);
  if (!audioBuffer) {
    return _loadAudioBuffer(path).then((buffer) => {
      if (buffer) {
        return _playSfxInstance(buffer, path, loop);
      }
      return null;
    });
  }

  // Acquire one cache reference for this playback; released when it ends/stops.
  TEMF._audioUsage.set(path, (TEMF._audioUsage.get(path) || 0) + 1);
  return _playSfxInstance(audioBuffer, path, loop);
}

function _playSfxInstance(buffer, path, loop) {
  let source = null;
  try {
    source = TEMF._audioContext.createBufferSource();
    source.buffer = buffer;
    source.loop = !!loop;
    source.connect(TEMF._sfxGain);
    source.start(0);
  } catch (e) {
    console.error('SFX playback failed:', e.message);
    _releaseAudioIfUnused(path);
    return null;
  }

  const node = { source, type: 'sfx', path, released: false };
  node.release = () => {
    if (node.released) return;
    node.released = true;
    const idx = TEMF._sfxNodes.indexOf(node);
    if (idx !== -1) TEMF._sfxNodes.splice(idx, 1);
    _releaseAudioIfUnused(path);
  };
  TEMF._sfxNodes.push(node);

  if (!loop) {
    source.onended = () => {
      try { source.disconnect(); } catch (e) {}
      node.release();
    };
  }

  return node;
}

function _stopSfxNode(node) {
  try {
    if (node && node.source) {
      node.source.onended = null;
      node.source.stop();
      node.source.disconnect();
    }
  } catch (e) {}
  if (node && typeof node.release === 'function') {
    node.release();
  } else {
    const idx = TEMF._sfxNodes.indexOf(node);
    if (idx !== -1) TEMF._sfxNodes.splice(idx, 1);
    if (node && node.path) _releaseAudioIfUnused(node.path);
  }
}

function _stopAllSfx() {
  for (let i = TEMF._sfxNodes.length - 1; i >= 0; i--) {
    _stopSfxNode(TEMF._sfxNodes[i]);
  }
}

function _stopSfxByPath(path) {
  for (let i = TEMF._sfxNodes.length - 1; i >= 0; i--) {
    if (TEMF._sfxNodes[i].path === path) {
      _stopSfxNode(TEMF._sfxNodes[i]);
    }
  }
}

function _releaseAudioIfUnused(path) {
  if (!path) return;
  let usage = TEMF._audioUsage.get(path) || 0;
  usage--;
  if (usage <= 0) {
    TEMF._audioUsage.delete(path);
    TEMF._audioCache.delete(path);
  } else {
    TEMF._audioUsage.set(path, usage);
  }
}

function _releaseBgm() {
  if (TEMF._bgmSource) {
    try {
      TEMF._bgmSource.onended = null;
      TEMF._bgmSource.stop();
      TEMF._bgmSource.disconnect();
    } catch (e) {}
    TEMF._bgmSource = null;
  }
  if (TEMF._bgmPath) {
    const path = TEMF._bgmPath;
    TEMF._bgmPath = null;
    _releaseAudioIfUnused(path);
  }
}

function _playBgm(path, loop) {
  if (!TEMF._audioContext) return;
  _resumeAudioContext();
  _releaseBgm();

  const audioBuffer = TEMF._audioCache.get(path);
  if (!audioBuffer) {
    return _loadAudioBuffer(path).then((buffer) => {
      if (buffer) {
        _playBgmInstance(buffer, loop !== false, path);
      }
    });
  }

  TEMF._audioUsage.set(path, (TEMF._audioUsage.get(path) || 0) + 1);
  _playBgmInstance(audioBuffer, loop !== false, path);
}

function _playBgmInstance(buffer, loop, path) {
  let source = null;
  try {
    source = TEMF._audioContext.createBufferSource();
    source.buffer = buffer;
    source.loop = loop || true;
    source.connect(TEMF._bgmGain);
    source.start(0);
    TEMF._bgmSource = source;
    TEMF._bgmPath = path || null;
  } catch (e) {
    console.error('BGM playback failed:', e.message);
    if (path) _releaseAudioIfUnused(path);
  }
}

function _stopBgm() {
  _releaseBgm();
}

function _pauseBgm() {
  if (!TEMF._audioContext || !TEMF._bgmSource) return;
  try {
    TEMF._audioContext.suspend();
  } catch (e) {}
}

function _resumeBgm() {
  if (!TEMF._audioContext) return;
  try {
    TEMF._audioContext.resume();
  } catch (e) {}
}

function _setMasterVolume(val) {
  TEMF._audioVolume = Math.max(0, Math.min(1, val));
  if (TEMF._masterGain) {
    TEMF._masterGain.gain.value = TEMF._audioMuted ? 0 : TEMF._audioVolume;
  }
}

function _setSfxVolume(val) {
  TEMF._audioSfxVolume = Math.max(0, Math.min(1, val));
  if (TEMF._sfxGain) {
    TEMF._sfxGain.gain.value = TEMF._audioMutedSfx ? 0 : TEMF._audioSfxVolume;
  }
}

function _setBgmVolume(val) {
  TEMF._audioBgmVolume = Math.max(0, Math.min(1, val));
  if (TEMF._bgmGain) {
    TEMF._bgmGain.gain.value = TEMF._audioMutedBgm ? 0 : TEMF._audioBgmVolume;
  }
}

function _setMuted(muted) {
  TEMF._audioMuted = !!muted;
  if (TEMF._masterGain) {
    TEMF._masterGain.gain.value = TEMF._audioMuted ? 0 : TEMF._audioVolume;
  }
}

function _cleanupSfxNodes() {
  for (let i = TEMF._sfxNodes.length - 1; i >= 0; i--) {
    const node = TEMF._sfxNodes[i];
    if (!node || !node.source) {
      TEMF._sfxNodes.splice(i, 1);
      if (node && typeof node.release === 'function') node.release();
      else if (node && node.path) _releaseAudioIfUnused(node.path);
    }
  }
}

const _AUDIO_EXTS = ['wav'];

function _isAudio(path) {
  const ext = path.split('.').pop().toLowerCase();
  return _AUDIO_EXTS.includes(ext);
}

function preload(resources) {
  let paths = [];

  if (resources) {
    if (typeof resources === 'string') {
      paths = [resources];
    } else if (Array.isArray(resources)) {
      for (const item of resources) {
        if (typeof item === 'string') {
          paths.push(item);
        } else if (item && typeof item === 'object') {
          if (item.images) paths = paths.concat(item.images);
          if (item.audio) paths = paths.concat(item.audio);
          if (item.path) paths.push(item.path);
        }
      }
    }
  }

  TEMF._preloadFailed = [];

  if (paths.length === 0) {
    TEMF._preloadDone = true;
  } else {
    TEMF._preloadDone = false;

    Promise.all(
      paths.map(async (path) => {
        try {
          if (_isAudio(path)) {
            if (TEMF._audioCache.has(path)) return;
            if (!TEMF._audioContext) _initAudio();
            const buffer = await _loadAudioBuffer(path);

            if (!buffer) {
              TEMF._preloadFailed.push(path);
              console.error('Preload failed (audio):', path);
            }
          } else {
            if (TEMF._textureCache.has(path)) return;
            const img = await _loadImage(path);

            if (img && TEMF._device) {
              const texture = await _createTexture(TEMF._device, img, !!path && path.endsWith('_font/kanit.png'));

              if (texture) {
                TEMF._textureCache.set(path, {
                  status: 'loaded',
                  texture: texture,
                  width: img.width,
                  height: img.height,
                  lastUsed: performance.now()
                });
              } else {
                TEMF._preloadFailed.push(path);
                console.error('Preload failed (image):', path);
              }
            } else {
              TEMF._preloadFailed.push(path);
              console.error('Preload failed (image):', path);
            }
          }
        } catch (err) {
          TEMF._preloadFailed.push(path);
          console.error('Preload failed:', path, err);
        }
      })
    ).then(() => {
      TEMF._preloadDone = true;
    });
  }
}

function checkpreload(reset) {
  if (reset === false) {
    TEMF._preloadDone = false;
    return false;
  }
  return TEMF._preloadDone !== false;
}

function preloadfailed() {
  if (!TEMF._preloadFailed) return false;
  return TEMF._preloadFailed.length > 0;
}

const audio = {
  play(path, type, loop) {
    if (!path || !type) return;

    if (type === 'sfx') {
      if (!TEMF._audioContext) _initAudio();
      _playSfx(path, loop);
    } else if (type === 'bgm') {
      if (!TEMF._audioContext) _initAudio();
      const loopVal = (loop === false) ? false : true;
      _playBgm(path, loopVal);
    }
  },
  stop(typeOrPath) {
    if (typeof typeOrPath === 'string') {
      _stopSfxByPath(typeOrPath);
    } else if (typeOrPath === 'bgm') {
      _stopBgm();
    } else {
      _stopBgm();
    }
  },
  pause() {
    _pauseBgm();
  },
  resume() {
    _resumeBgm();
  },
  get volume() {
    return TEMF._audioVolume;
  },
  set volume(val) {
    _setMasterVolume(val);
  },
  get sfxVolume() {
    return TEMF._audioSfxVolume;
  },
  set sfxVolume(val) {
    _setSfxVolume(val);
  },
  get bgmVolume() {
    return TEMF._audioBgmVolume;
  },
  set bgmVolume(val) {
    _setBgmVolume(val);
  },
  get mutedSfx() {
    return TEMF._audioMutedSfx;
  },
  set mutedSfx(val) {
    TEMF._audioMutedSfx = val;
    if (TEMF._sfxGain) {
      TEMF._sfxGain.gain.value = val ? 0 : TEMF._audioSfxVolume;
    }
  },
  get mutedBgm() {
    return TEMF._audioMutedBgm;
  },
  set mutedBgm(val) {
    TEMF._audioMutedBgm = val;
    if (TEMF._bgmGain) {
      TEMF._bgmGain.gain.value = val ? 0 : TEMF._audioBgmVolume;
    }
  },
};

// ============================================================
// Game loop & bootstrap
// ============================================================

function _perfFinishFrame(now, frameStart, updateMs, drawMs, renderMs, peakUpdate, peakDraw, peakRender, frameDelta) {
  const perf = TEMF._perf;
  if (!perf || typeof window === 'undefined') return;
  if (!perf.windowStart) perf.windowStart = frameStart;
  perf.frames += 1;
  perf.frameMsSum += frameDelta;
  if (frameDelta > 0) {
    perf.frameDeltas.push(frameDelta);
    if (perf.frameDeltas.length > 120) perf.frameDeltas.shift();
  }
  perf.busyMs += performance.now() - frameStart;
  perf.updateMs += updateMs;
  perf.drawMs += drawMs;
  perf.renderMs += renderMs;
  perf.peakUpdateMs = Math.max(perf.peakUpdateMs, peakUpdate);
  perf.peakDrawMs = Math.max(perf.peakDrawMs, peakDraw);
  perf.peakRenderMs = Math.max(perf.peakRenderMs, peakRender);
  const end = performance.now();
  const elapsed = end - perf.windowStart;
  if (elapsed < 500 || perf.frames === 0) return;
  const frames = perf.frames;
  const avgFrame = perf.frameMsSum / frames;
  const delays = perf.frameDeltas.slice().sort((a, b) => a - b);
  const p99 = delays.length ? delays[Math.min(delays.length - 1, Math.floor(delays.length * 0.99))] : avgFrame;
  const fps = frames * 1000 / elapsed;
  const low1Fps = p99 > 0 ? 1000 / p99 : fps;
  const heap = performance.memory && typeof performance.memory.usedJSHeapSize === 'number'
    ? Math.round((performance.memory.usedJSHeapSize / (1024 * 1024)) * 10) / 10
    : null;
  const hotspots = [
    { name: 'update()', selfMs: perf.updateMs / frames, totalMs: perf.updateMs / frames, percent: avgFrame > 0 ? (perf.updateMs / frames) / avgFrame * 100 : 0, calls: frames, peakMs: perf.peakUpdateMs },
    { name: 'draw()', selfMs: perf.drawMs / frames, totalMs: perf.drawMs / frames, percent: avgFrame > 0 ? (perf.drawMs / frames) / avgFrame * 100 : 0, calls: frames, peakMs: perf.peakDrawMs },
    { name: 'render()', selfMs: perf.renderMs / frames, totalMs: perf.renderMs / frames, percent: avgFrame > 0 ? (perf.renderMs / frames) / avgFrame * 100 : 0, calls: frames, peakMs: perf.peakRenderMs },
  ];
  let textureBytes = 0;
  if (TEMF._textureCache && typeof TEMF._textureCache.forEach === 'function') {
    TEMF._textureCache.forEach((entry) => {
      if (entry && entry.status === 'loaded' && entry.width > 0 && entry.height > 0) {
        textureBytes += entry.width * entry.height * 4;
      }
    });
  }
  const message = {
    type: 'tmg-perf',
    fps,
    low1Fps,
    frameMs: avgFrame,
    drawCalls: TEMF._lastDrawCalls || 0,
    jsHeapMb: heap,
    cpuPercent: Math.min(100, Math.round((perf.busyMs / elapsed) * 1000) / 10),
    gpuPercent: Math.min(100, Math.round((perf.renderMs / elapsed) * 1000) / 10),
    gpuFrameMs: perf.renderMs / frames,
    gpuMemoryMb: Math.round((textureBytes / (1024 * 1024)) * 10) / 10,
    gpuBackend: TEMF._gpuBackend || 'webgpu',
    gpuRenderer: TEMF._gpuRenderer || '',
    hotspots,
  };
  try {
    if (window.parent && window.parent !== window) window.parent.postMessage(message, '*');
  } catch (e) { /* sandboxed parent */ }
  perf.windowStart = end;
  perf.frames = 0;
  perf.frameMsSum = 0;
  perf.busyMs = 0;
  perf.updateMs = 0;
  perf.drawMs = 0;
  perf.renderMs = 0;
  perf.peakUpdateMs = 0;
  perf.peakDrawMs = 0;
  perf.peakRenderMs = 0;
}

function gameLoop() {
  const now = performance.now();
  const elapsed = Math.min((now - TEMF._lastTime) / 1000, 0.25);
  TEMF._lastTime = now;
  TEMF._accumulator += elapsed;
  const perf = TEMF._perf;
  const frameStart = performance.now();
  const frameDelta = perf && perf.lastFrameAt ? Math.max(0, now - perf.lastFrameAt) : 0;
  if (perf) perf.lastFrameAt = now;
  let updateMs = 0, drawMs = 0, renderMs = 0;
  let peakUpdate = 0, peakDraw = 0, peakRender = 0;

  while (TEMF._accumulator >= TEMF._step) {
    const t0 = performance.now();
    if (TEMF._game && typeof TEMF._game.update === 'function') {
      TEMF._game.update(TEMF._step);
    }
    const t1 = performance.now();
    if (TEMF._game && typeof TEMF._game.draw === 'function') {
      TEMF._game.draw();
    }
    const t2 = performance.now();
    _cleanupSfxNodes();
    _draw();
    const t3 = performance.now();
    const u = t1 - t0, d = t2 - t1, r = t3 - t2;
    updateMs += u; drawMs += d; renderMs += r;
    peakUpdate = Math.max(peakUpdate, u);
    peakDraw = Math.max(peakDraw, d);
    peakRender = Math.max(peakRender, r);
    TEMF._accumulator -= TEMF._step;
  }

  _perfFinishFrame(now, frameStart, updateMs, drawMs, renderMs, peakUpdate, peakDraw, peakRender, frameDelta);
  requestAnimationFrame(gameLoop);
}

function _onFocusLost() {
  TEMF._tabSwitched = true;
  TEMF._bgmWasPlaying = !!TEMF._bgmSource && TEMF._audioContext && TEMF._audioContext.state === 'running';
  _setMuted(true);
  _releaseAllInput();
}

function _onFocusGain() {
  _setMuted(false);
  _releaseAllInput();
  if (TEMF._bgmWasPlaying) {
    const isPlayingNow = !!TEMF._bgmSource && TEMF._audioContext && TEMF._audioContext.state === 'running';
    if (!isPlayingNow) location.reload();
  }
}

function _initVisibility() {
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) _onFocusLost();
      else _onFocusGain();
    });
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('blur', _onFocusLost);
    window.addEventListener('focus', _onFocusGain);
  }
}

function _bootstrap() {
  if (TEMF._started) return;

  TEMF._fps = TEMF._fps || 60;
  TEMF._step = 1 / TEMF._fps;
  TEMF._accumulator = 0;
  TEMF._lastTime = 0;
  TEMF._started = true;

  initWebGPU().then(async () => {
    await _loadFont();
    window.addEventListener('orientationchange', resizeCanvas);
    window.addEventListener('resize', resizeCanvas);
    _initKeyboard();
    _initMouse();
    _initTouch();
    _initVisibility();
    TEMF._lastTime = performance.now();
    gameLoop();
  }).catch(err => {
    console.error('TEMF initialization failed:', err);
  });
}

// For game code written as its own ES module (top-level functions there
// are NOT auto-exposed on window the way a classic <script> would be),
// call setGame({ update, draw }) instead of assigning window.update/draw.
// Safe to call whether or not the engine has already auto-started: it
// always updates TEMF._game, and only runs the one-time bootstrap if
// nothing has started it yet.
function setGame(gameObj) {
  TEMF._game = gameObj || {};
  _bootstrap();
}

function fps(fpsValue) {
  TEMF._fps = fpsValue;
  TEMF._step = 1 / TEMF._fps;
}

function getCanvasSize() {
  if (!TEMF._canvas) {
    return { width: 0, height: 0 };
  }
  return {
    width: TEMF._canvas.width,
    height: TEMF._canvas.height
  };
}

function requestFullscreen() {
  if (document.documentElement.requestFullscreen) {
    document.documentElement.requestFullscreen();
  } else if (document.documentElement.webkitRequestFullscreen) {
    document.documentElement.webkitRequestFullscreen();
  } else if (document.documentElement.msRequestFullscreen) {
    document.documentElement.msRequestFullscreen();
  }
}

function exitFullscreen() {
  if (document.exitFullscreen) {
    document.exitFullscreen();
  } else if (document.webkitExitFullscreen) {
    document.webkitExitFullscreen();
  } else if (document.msExitFullscreen) {
    document.msExitFullscreen();
  }
}

function setFullscreenCallback(callback) {
  TEMF._fullscreenCallback = callback;
}

function _handleFullscreenChange() {
  if (TEMF._fullscreenCallback) {
    TEMF._fullscreenCallback();
  }
}

function hasTabSwitched(reset) {
  if (reset === false) {
    TEMF._tabSwitched = false;
    return false;
  }
  return !!TEMF._tabSwitched;
}

function unload(path) {
  if (!path || typeof path !== 'string') {
    throw new Error('unload(): invalid path');
  }

  if (TEMF._imageElements.has(path)) {
    if (!TEMF._textureCache.has(path)) {
      throw new Error(`unload(): texture not found "${path}"`);
    }

    TEMF._imageElements.delete(path);

    const entry = TEMF._textureCache.get(path);

    if (entry && entry.texture) {
      try {
        entry.texture.destroy();
      } catch (e) {}

      if (TEMF._imageBindGroups) {
        TEMF._imageBindGroups.delete(entry.texture);
      }
    }

    TEMF._textureCache.delete(path);
    TEMF._pendingImageDraws = TEMF._pendingImageDraws.filter(d => d.path !== path);
    return;
  }

  if (TEMF._bgmPath === path) {
    _releaseBgm();
    TEMF._audioCache.delete(path);
    TEMF._audioUsage.delete(path);
    return;
  }

  if (TEMF._audioCache.has(path) || TEMF._audioUsage.has(path)) {
    _stopSfxByPath(path);
    TEMF._audioCache.delete(path);
    TEMF._audioUsage.delete(path);
    return;
  }

  throw new Error(`unload(): image not found "${path}"`);
}

document.addEventListener('fullscreenchange', _handleFullscreenChange);
document.addEventListener('webkitfullscreenchange', _handleFullscreenChange);
document.addEventListener('msfullscreenchange', _handleFullscreenChange);

// ============================================================
// Public API / global exports
// ============================================================

if (typeof window !== 'undefined') {
  window.setGame = setGame;
  window.fps = fps;
  window.getCanvasSize = getCanvasSize;
  window.requestFullscreen = requestFullscreen;
  window.exitFullscreen = exitFullscreen;
  window.setFullscreenCallback = setFullscreenCallback;
  window.hasTabSwitched = hasTabSwitched;
  window.unload = unload;
  window.rect = _rect;
  window.image = _image;
  window.text = text;
  window.textWidth = textWidth;
  window.key = key;
  window.hitbox = hitbox;
  window.checkhit = checkhit;
  window.mouse = mouse;
  window.touch = touch;
  window.audio = audio;
  window.preload = preload;
  window.checkpreload = checkpreload;
  window.preloadfailed = preloadfailed;

  // Load game.js only after every window.* binding above is in place,
  // so game.js can safely call setGame()/rect()/touch.* etc. as soon as
  // it starts running, regardless of <script> ordering in index.html.
  import('./game.js').catch((err) => {
    console.error('Failed to load game.js:', err);
  });
}
