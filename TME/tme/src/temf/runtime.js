/**
 * TEMF — Time Engine Mini Fast Runtime (WebAssembly)
 *
 * Copyright (C) 2026 Time And Time Studio
 *
 * Date: 20/09/2026
 *
 * Game logic runs as TSLB bytecode inside temf.wasm (the TMR virtual
 * machine compiled to WebAssembly). This file is the browser host: it
 * loads game.wasm, copies the embedded bytecode/font tables into wasm
 * memory, feeds input, decodes audio and renders the resulting canvas
 * draw commands. Built-in tools that register a JavaScript scene through
 * window.setGame() use the same host drawing facade.
 */

'use strict';

(function() {
  if (typeof window === 'undefined') return;

  const TEMF = {
    mode: 'idle',
    canvas: null,
    ctx: null,
    baseUrl: '',
    wasm: null,
    images: new Map(),
    imagePromises: new Map(),
    imageErrors: new Set(),
    imageFailedLogged: new Set(),
    textureBytes: 0,
    drawCalls: 0,
    tintCache: new Map(),
    font: null,
    fontLoading: null,
    keyPressed: new Set(),
    mouseX: 0,
    mouseY: 0,
    mouseButtons: new Map(),
    touchSlots: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
    touchPointerToSlot: new Map(),
    tabSwitched: false,
    audio: null,
    preload: null,
    compat: null,
    perf: null,
  };

  // ============================================================
  // Utilities
  // ============================================================

  const textDecoder = new TextDecoder();
  const textEncoder = new TextEncoder();

  function findRuntimeScript() {
    const scripts = document.querySelectorAll('script[src]');
    for (let i = 0; i < scripts.length; i++) {
      const src = scripts[i].src || '';
      if (/(?:^|\/)temf\.js(?:\?|#|$)/.test(src)) return scripts[i];
    }
    return null;
  }

  function findBaseUrl(script) {
    if (script && script.src) {
      const idx = script.src.lastIndexOf('/');
      if (idx !== -1) return new URL(script.src.slice(0, idx + 1), location.href).href;
    }
    return new URL('./', location.href).href;
  }

  function assetUrl(path) {
    return new URL(path, TEMF.baseUrl).href;
  }

  function clamp01(v) {
    if (!(v > 0)) return 0;
    if (v > 1) return 1;
    return v;
  }

  function parseColor(color) {
    if (!color || typeof color !== 'string') {
      throw new Error(`_parseColor: invalid color value ${JSON.stringify(color)} (expected a hex string like "#rrggbb")`);
    }
    const hex = color.trim();
    const m8 = hex.match(/^#?([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/);
    if (m8) {
      return [parseInt(m8[1], 16) / 255, parseInt(m8[2], 16) / 255, parseInt(m8[3], 16) / 255, 1];
    }
    const m16 = hex.match(/^#?([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/);
    if (m16) {
      return [parseInt(m16[1], 16) / 255, parseInt(m16[2], 16) / 255, parseInt(m16[3], 16) / 255, parseInt(m16[4], 16) / 255];
    }
    throw new Error(`_parseColor: invalid color format "${color}" (expected "#rrggbb" or "#rrggbbaa")`);
  }

  function cssColor(r, g, b, a) {
    return `rgba(${Math.round(clamp01(r) * 255)},${Math.round(clamp01(g) * 255)},${Math.round(clamp01(b) * 255)},${clamp01(a)})`;
  }

  // ============================================================
  // Host renderer (Canvas 2D)
  // ============================================================

  function initCanvas() {
    const canvas = document.getElementById('game');
    if (!canvas) throw new Error('Canvas #game not found in DOM.');
    TEMF.canvas = canvas;
    TEMF.ctx = canvas.getContext('2d', { alpha: false });
    if (!TEMF.ctx) throw new Error('Canvas 2D is not supported by this browser.');
    resizeCanvas();
  }

  function resizeCanvas() {
    const canvas = TEMF.canvas;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round((canvas.clientWidth || 300) * dpr));
    const height = Math.max(1, Math.round((canvas.clientHeight || 150) * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    if (TEMF.ctx) {
      TEMF.ctx.imageSmoothingEnabled = true;
      TEMF.ctx.imageSmoothingQuality = 'high';
    }
    if (TEMF.wasm) {
      try { TEMF.wasm.tmr_web_set_canvas(canvas.width, canvas.height); } catch (e) {}
    }
  }

  function clearCanvas() {
    if (!TEMF.ctx) return;
    const c = TEMF.canvas;
    TEMF.ctx.setTransform(1, 0, 0, 1, 0, 0);
    TEMF.ctx.globalAlpha = 1;
    TEMF.ctx.fillStyle = '#000000';
    TEMF.ctx.fillRect(0, 0, c.width, c.height);
    TEMF.drawCalls = 0;
  }

  function drawRect(x, y, w, h, r, g, b, a, rotation, scale) {
    const ctx = TEMF.ctx;
    if (!ctx) return;
    const rot = typeof rotation === 'number' ? rotation : 0;
    const scl = typeof scale === 'number' ? scale : 1;
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    if (rot !== 0) ctx.rotate(rot * Math.PI / 180);
    if (scl !== 1) ctx.scale(scl, scl);
    ctx.fillStyle = cssColor(r, g, b, a);
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.restore();
    TEMF.drawCalls++;
  }

  function loadImage(path) {
    if (TEMF.images.has(path)) return Promise.resolve(TEMF.images.get(path));
    if (TEMF.imagePromises.has(path)) return TEMF.imagePromises.get(path);
    const promise = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        TEMF.images.set(path, img);
        TEMF.imagePromises.delete(path);
        TEMF.textureBytes += (img.naturalWidth || img.width || 0) * (img.naturalHeight || img.height || 0) * 4;
        resolve(img);
      };
      img.onerror = () => {
        TEMF.imagePromises.delete(path);
        TEMF.imageErrors.add(path);
        reject(new Error('Failed to load image: ' + path));
      };
      img.src = assetUrl(path);
    });
    TEMF.imagePromises.set(path, promise);
    return promise;
  }

  function requestImage(path) {
    if (TEMF.images.has(path) || TEMF.imageErrors.has(path)) return;
    loadImage(path).catch((err) => {
      if (!TEMF.imageFailedLogged.has(path)) {
        TEMF.imageFailedLogged.add(path);
        console.error(err.message);
      }
    });
  }

  function drawImagePath(path, x, y, rotation, scale, alpha, cropX, cropY, cropEndX, cropEndY) {
    const ctx = TEMF.ctx;
    if (!ctx) return;
    const img = TEMF.images.get(path);
    if (!img) { requestImage(path); return; }
    const texW = img.naturalWidth || img.width || 0;
    const texH = img.naturalHeight || img.height || 0;
    if (texW <= 0 || texH <= 0) return;
    const optRotation = typeof rotation === 'number' ? rotation : 0;
    const optScale = typeof scale === 'number' ? scale : 1;
    const optAlpha = (alpha !== undefined && alpha !== null) ? alpha : 1;
    const optCropX = typeof cropX === 'number' ? cropX : 0;
    const optCropY = typeof cropY === 'number' ? cropY : 0;
    const optCropEndX = typeof cropEndX === 'number' ? cropEndX : 0;
    const optCropEndY = typeof cropEndY === 'number' ? cropEndY : 0;
    // Spritesheet crops are drawn at the cropped frame's own size, not
    // stretched to the full source texture (which squashed frames on
    // horizontal/vertical sheets). Uncropped calls still use natural size.
    const sx = Math.max(0, Math.min(texW, optCropX));
    const sy = Math.max(0, Math.min(texH, optCropY));
    const endX = Math.max(sx, Math.min(texW, optCropEndX > 0 ? optCropEndX : texW));
    const endY = Math.max(sy, Math.min(texH, optCropEndY > 0 ? optCropEndY : texH));
    const sw = endX - sx;
    const sh = endY - sy;
    if (!(sw > 0) || !(sh > 0)) return;
    const dstW = sw;
    const dstH = sh;
    ctx.save();
    ctx.globalAlpha = clamp01(optAlpha);
    // Game sprite textures used nearest filtering in the old GPU pipeline;
    // keep them crisp (the font atlas still uses smoothing in drawGlyph).
    ctx.imageSmoothingEnabled = false;
    // Scale is anchored at the given top-left (x, y) so a scaled image keeps
    // its corner at the same spot instead of drifting toward its center.
    // Rotation still pivots around the image frame's center.
    ctx.translate(x, y);
    if (optScale !== 1) ctx.scale(optScale, optScale);
    if (optRotation !== 0) {
      ctx.translate(dstW / 2, dstH / 2);
      ctx.rotate(optRotation * Math.PI / 180);
      ctx.translate(-dstW / 2, -dstH / 2);
    }
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dstW, dstH);
    ctx.restore();
    ctx.globalAlpha = 1;
    TEMF.drawCalls++;
  }

  function tintedAtlas(r, g, b) {
    const key = `${Math.round(clamp01(r) * 255)},${Math.round(clamp01(g) * 255)},${Math.round(clamp01(b) * 255)}`;
    if (key === '255,255,255') return TEMF.images.get('_font/kanit.png');
    let tinted = TEMF.tintCache.get(key);
    if (tinted) return tinted;
    const atlas = TEMF.images.get('_font/kanit.png');
    if (!atlas) return null;
    tinted = document.createElement('canvas');
    tinted.width = atlas.naturalWidth || atlas.width;
    tinted.height = atlas.naturalHeight || atlas.height;
    const tctx = tinted.getContext('2d');
    tctx.drawImage(atlas, 0, 0);
    tctx.globalCompositeOperation = 'source-in';
    tctx.fillStyle = `rgb(${key})`;
    tctx.fillRect(0, 0, tinted.width, tinted.height);
    if (TEMF.tintCache.size >= 24) {
      const first = TEMF.tintCache.keys().next().value;
      TEMF.tintCache.delete(first);
    }
    TEMF.tintCache.set(key, tinted);
    return tinted;
  }

  function drawGlyph(x, y, w, h, u0, v0, u1, v1, r, g, b, a) {
    const ctx = TEMF.ctx;
    if (!ctx) return;
    const atlas = TEMF.images.get('_font/kanit.png');
    if (!atlas) { requestImage('_font/kanit.png'); return; }
    const source = tintedAtlas(r, g, b);
    if (!source) return;
    const aw = atlas.naturalWidth || atlas.width;
    const ah = atlas.naturalHeight || atlas.height;
    const sx = u0 * aw;
    const sy = v0 * ah;
    const sw = (u1 - u0) * aw;
    const sh = (v1 - v0) * ah;
    if (!(sw > 0) || !(sh > 0)) return;
    ctx.globalAlpha = clamp01(a);
    ctx.drawImage(source, sx, sy, sw, sh, x, y, w, h);
    ctx.globalAlpha = 1;
    TEMF.drawCalls++;
  }

  // ============================================================
  // Host audio
  // ============================================================

  function createAudioHost() {
    const host = {
      ctx: null,
      initialized: false,
      cache: new Map(),
      usage: new Map(),
      sfxNodes: [],
      bgmSource: null,
      bgmGain: null,
      bgmPath: null,
      sfxGain: null,
      masterGain: null,
      volume: 1,
      sfxVolume: 1,
      bgmVolume: 1,
      mutedSfx: false,
      mutedBgm: false,
      focusMuted: false,

      init() {
        if (this.initialized) return;
        try {
          const Ctor = window.AudioContext || window.webkitAudioContext;
          if (!Ctor) return;
          this.ctx = new Ctor();
          this.initialized = true;
          this.masterGain = this.ctx.createGain();
          this.masterGain.connect(this.ctx.destination);
          this.sfxGain = this.ctx.createGain();
          this.sfxGain.connect(this.masterGain);
          this.bgmGain = this.ctx.createGain();
          this.bgmGain.connect(this.masterGain);
          this.applyGains();
        } catch (e) {
          console.error('Failed to initialize audio:', e.message);
          this.ctx = null;
        }
      },

      applyGains() {
        if (this.masterGain) this.masterGain.gain.value = this.focusMuted ? 0 : clamp01(this.volume);
        if (this.sfxGain) this.sfxGain.gain.value = this.mutedSfx ? 0 : clamp01(this.sfxVolume);
        if (this.bgmGain) this.bgmGain.gain.value = this.mutedBgm ? 0 : clamp01(this.bgmVolume);
      },

      setMix(volume, sfxVolume, bgmVolume, mutedSfx, mutedBgm) {
        this.volume = clamp01(Number(volume));
        this.sfxVolume = clamp01(Number(sfxVolume));
        this.bgmVolume = clamp01(Number(bgmVolume));
        this.mutedSfx = !!mutedSfx;
        this.mutedBgm = !!mutedBgm;
        this.applyGains();
      },

      syncWasm() {
        const wasm = TEMF.wasm;
        if (!wasm || typeof wasm.tmr_web_audio_state !== 'function') return;
        try {
          const ptr = wasm.tmr_web_audio_state();
          const dv = new DataView(wasm.memory.buffer);
          this.setMix(
            dv.getFloat64(ptr, true),
            dv.getFloat64(ptr + 8, true),
            dv.getFloat64(ptr + 16, true),
            dv.getFloat64(ptr + 24, true),
            dv.getFloat64(ptr + 32, true)
          );
        } catch (e) {}
      },

      resumeContext() {
        if (this.ctx && this.ctx.state === 'suspended') {
          try { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
        }
      },

      async decode(arrayBuffer) {
        if (!this.ctx) return null;
        try { return await this.ctx.decodeAudioData(arrayBuffer); }
        catch (e) { console.error('Failed to decode audio:', e.message); return null; }
      },

      async loadBuffer(path) {
        if (this.cache.has(path)) {
          this.usage.set(path, (this.usage.get(path) || 0) + 1);
          return this.cache.get(path);
        }
        try {
          const response = await fetch(assetUrl(path));
          if (!response.ok) throw new Error(`Failed to load audio: ${path}`);
          const buffer = await this.decode(await response.arrayBuffer());
          if (buffer) {
            this.cache.set(path, buffer);
            this.usage.set(path, 1);
          }
          return buffer;
        } catch (e) {
          console.error(e.message);
          return null;
        }
      },

      releaseIfUnused(path) {
        if (!path) return;
        let usage = this.usage.get(path) || 0;
        usage--;
        if (usage <= 0) {
          this.usage.delete(path);
          this.cache.delete(path);
        } else {
          this.usage.set(path, usage);
        }
      },

      playSfxInstance(buffer, path, loop) {
        let source = null;
        try {
          source = this.ctx.createBufferSource();
          source.buffer = buffer;
          source.loop = !!loop;
          source.connect(this.sfxGain);
          source.start(0);
        } catch (e) {
          console.error('SFX playback failed:', e.message);
          this.releaseIfUnused(path);
          return null;
        }
        const node = { source, type: 'sfx', path, released: false };
        node.release = () => {
          if (node.released) return;
          node.released = true;
          const idx = this.sfxNodes.indexOf(node);
          if (idx !== -1) this.sfxNodes.splice(idx, 1);
          this.releaseIfUnused(path);
        };
        this.sfxNodes.push(node);
        if (!loop) {
          source.onended = () => {
            try { source.disconnect(); } catch (e) {}
            node.release();
          };
        }
        return node;
      },

      playSfx(path, loop) {
        if (!this.ctx) return;
        this.resumeContext();
        const buffer = this.cache.get(path);
        if (!buffer) {
          this.loadBuffer(path).then((loaded) => {
            if (loaded) this.playSfxInstance(loaded, path, loop);
          });
          return;
        }
        this.usage.set(path, (this.usage.get(path) || 0) + 1);
        this.playSfxInstance(buffer, path, loop);
      },

      stopSfxNode(node) {
        try {
          if (node && node.source) {
            node.source.onended = null;
            node.source.stop();
            node.source.disconnect();
          }
        } catch (e) {}
        if (node && typeof node.release === 'function') node.release();
      },

      stopAllSfx() {
        for (let i = this.sfxNodes.length - 1; i >= 0; i--) this.stopSfxNode(this.sfxNodes[i]);
      },

      stopSfxByPath(path) {
        for (let i = this.sfxNodes.length - 1; i >= 0; i--) {
          if (this.sfxNodes[i].path === path) this.stopSfxNode(this.sfxNodes[i]);
        }
      },

      releaseBgm() {
        if (this.bgmSource) {
          try {
            this.bgmSource.onended = null;
            this.bgmSource.stop();
            this.bgmSource.disconnect();
          } catch (e) {}
          this.bgmSource = null;
        }
        if (this.bgmPath) {
          const path = this.bgmPath;
          this.bgmPath = null;
          this.releaseIfUnused(path);
        }
      },

      playBgmInstance(buffer, loop, path) {
        try {
          const source = this.ctx.createBufferSource();
          source.buffer = buffer;
          source.loop = loop !== false;
          source.connect(this.bgmGain);
          source.start(0);
          this.bgmSource = source;
          this.bgmPath = path || null;
        } catch (e) {
          console.error('BGM playback failed:', e.message);
          if (path) this.releaseIfUnused(path);
        }
      },

      playBgm(path, loop) {
        if (!this.ctx) return;
        this.resumeContext();
        this.releaseBgm();
        const buffer = this.cache.get(path);
        if (!buffer) {
          this.loadBuffer(path).then((loaded) => {
            if (loaded) this.playBgmInstance(loaded, loop !== false, path);
          });
          return;
        }
        this.usage.set(path, (this.usage.get(path) || 0) + 1);
        this.playBgmInstance(buffer, loop !== false, path);
      },

      stopBgm() { this.releaseBgm(); },

      pause() {
        if (!this.ctx) return;
        try { this.ctx.suspend(); } catch (e) {}
      },

      resume() {
        if (!this.ctx) return;
        try { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
      },

      play(path, type, loop) {
        if (!path || !type) return;
        if (!this.ctx) this.init();
        if (!this.ctx) return;
        if (type === 'sfx') this.playSfx(path, !!loop);
        else if (type === 'bgm') this.playBgm(path, loop !== false);
      },

      stop(target) {
        if (!target || target === 'bgm') {
          this.stopBgm();
          return;
        }
        if (this.bgmPath === target) this.stopBgm();
        this.stopSfxByPath(target);
      },

      unload(path) {
        if (this.bgmPath === path) {
          this.releaseBgm();
          this.cache.delete(path);
          this.usage.delete(path);
          return true;
        }
        if (this.cache.has(path) || this.usage.has(path)) {
          this.stopSfxByPath(path);
          this.cache.delete(path);
          this.usage.delete(path);
          return true;
        }
        return false;
      },
    };
    return host;
  }

  // ============================================================
  // Preload state (shared by wasm and tool modes)
  // ============================================================

  function createPreloadHost() {
    const state = {
      batchPending: 0,
      done: false,
      failed: [],
      paths: new Set(),
    };
    function isAudio(path) {
      return path.split('.').pop().toLowerCase() === 'wav';
    }
    function settle(ok, path) {
      if (!ok) state.failed.push(path);
      state.batchPending = Math.max(0, state.batchPending - 1);
      if (state.batchPending === 0) state.done = true;
    }
    return {
      begin() {
        state.failed = [];
        state.batchPending = 0;
        state.done = false;
        Promise.resolve().then(() => {
          if (state.batchPending === 0) state.done = true;
        });
      },
      add(path) {
        if (!path || typeof path !== 'string') return false;
        if (isAudio(path)) {
          if (!TEMF.audio.ctx) TEMF.audio.init();
          state.batchPending++;
          const already = TEMF.audio.cache.get(path);
          Promise.resolve().then(async () => {
            if (already) { settle(true, path); return; }
            const buffer = await TEMF.audio.loadBuffer(path);
            if (!buffer) console.error('Preload failed (audio):', path);
            settle(!!buffer, path);
          });
          return true;
        }
        if (TEMF.images.has(path)) {
          state.batchPending++;
          Promise.resolve().then(() => settle(true, path));
          return true;
        }
        state.batchPending++;
        Promise.resolve().then(async () => {
          try {
            await loadImage(path);
            settle(true, path);
          } catch (e) {
            console.error('Preload failed (image):', path);
            settle(false, path);
          }
        });
        return true;
      },
      done(reset) {
        if (reset) {
          state.done = false;
          return false;
        }
        return state.done && state.batchPending === 0;
      },
      failed() {
        return state.failed.length > 0;
      },
    };
  }

  // ============================================================
  // Input
  // ============================================================

  const KEY_ALIASES = {
    'SPACE': ' ', 'ENTER': 'enter', 'ESC': 'escape', 'CTRL': 'control',
    'SHIFT': 'shift', 'ALT': 'alt', 'META': 'meta', 'FN': 'fn',
    'CAPSLOCK': 'capslock', 'NUMLOCK': 'numlock', 'SCROLLLOCK': 'scrolllock',
    'TAB': 'tab', 'UP': 'arrowup', 'DOWN': 'arrowdown', 'LEFT': 'arrowleft',
    'RIGHT': 'arrowright', 'HOME': 'home', 'END': 'end', 'PAGEUP': 'pageup',
    'PAGEDOWN': 'pagedown', 'BACKSPACE': 'backspace', 'DELETE': 'delete',
    'INSERT': 'insert', 'CLEAR': 'clear', 'PAUSE': 'pause', 'PRINTSCREEN': 'printscreen',
    'NUMPAD0': 'numpad0', 'NUMPAD1': 'numpad1', 'NUMPAD2': 'numpad2',
    'NUMPAD3': 'numpad3', 'NUMPAD4': 'numpad4', 'NUMPAD5': 'numpad5',
    'NUMPAD6': 'numpad6', 'NUMPAD7': 'numpad7', 'NUMPAD8': 'numpad8',
    'NUMPAD9': 'numpad9', 'NUMPADADD': 'numpadadd',
    'NUMPADSUB': 'numpadsubtract', 'NUPMUL': 'numpadmultiply',
    'NUMPADMUL': 'numpadmultiply', 'NUMPADDIV': 'numpaddivide',
    'NUMPADDEC': 'numpaddecimal', 'NUMPADENTER': 'numpadenter',
    'NUMPADEQUAL': 'numpadequal', 'NUMPADCOMMA': 'numpadcomma',
    'NUMPADPARENLEFT': 'numpadparenleft', 'NUMPADPARENRIGHT': 'numpadparenright',
  };

  function keyEventNames(e) {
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

  function withCString(str, fn) {
    const wasm = TEMF.wasm;
    if (!wasm) return 0;
    const bytes = textEncoder.encode(String(str));
    const ptr = wasm.tmr_web_alloc(bytes.length + 1);
    if (!ptr) return 0;
    try {
      const view = new Uint8Array(wasm.memory.buffer, ptr, bytes.length + 1);
      view.set(bytes);
      view[bytes.length] = 0;
      return fn(ptr);
    } finally {
      wasm.tmr_web_free(ptr);
    }
  }

  function releaseAllInput() {
    TEMF.keyPressed.clear();
    for (const [, state] of TEMF.mouseButtons) state.down = false;
    for (const slot of TEMF.touchSlots) { slot.x = 0; slot.y = 0; }
    TEMF.touchPointerToSlot.clear();
    if (TEMF.wasm) {
      if (TEMF.mode === 'wasm') {
        try { TEMF.wasm.tmr_web_release_input(); } catch (e) {}
      }
    }
  }

  function unlockAudio() {
    try {
      if (!TEMF.audio.ctx) TEMF.audio.init();
      TEMF.audio.resumeContext();
    } catch (e) {}
  }

  function initInput() {
    const canvas = TEMF.canvas;
    if (!canvas) return;
    canvas.tabIndex = 0;

    for (const type of ['keydown', 'keypress', 'keyup']) {
      canvas.addEventListener(type, (e) => {
        e.preventDefault();
        e.stopPropagation();
        unlockAudio();
        const names = keyEventNames(e);
        if (type === 'keyup') {
          for (const name of names) {
            TEMF.keyPressed.delete(name);
            if (TEMF.wasm) withCString(name, (ptr) => TEMF.wasm.tmr_web_key_event(ptr, 0));
          }
        } else {
          for (const name of names) {
            TEMF.keyPressed.add(name);
            if (TEMF.wasm) withCString(name, (ptr) => TEMF.wasm.tmr_web_key_event(ptr, 1));
          }
        }
      }, { passive: false });
    }
    canvas.addEventListener('blur', releaseAllInput);
    canvas.addEventListener('pointerdown', () => {
      if (typeof canvas.focus === 'function') canvas.focus();
    });

    function mouseCoords(e) {
      const sx = canvas.width / Math.max(1, canvas.clientWidth);
      const sy = canvas.height / Math.max(1, canvas.clientHeight);
      return { x: e.offsetX * sx, y: e.offsetY * sy };
    }

    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') return;
      unlockAudio();
      if (typeof canvas.focus === 'function') canvas.focus();
      const p = mouseCoords(e);
      TEMF.mouseX = p.x;
      TEMF.mouseY = p.y;
      if (TEMF.wasm) TEMF.wasm.tmr_web_pointer_move(p.x, p.y);
      const btn = e.button;
      TEMF.mouseButtons.set(String(btn), { down: true });
      if (TEMF.wasm) TEMF.wasm.tmr_web_mouse_button(btn, 1);
    });

    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const p = mouseCoords(e);
      TEMF.mouseX = p.x;
      TEMF.mouseY = p.y;
      if (TEMF.wasm) TEMF.wasm.tmr_web_pointer_move(p.x, p.y);
    });

    canvas.addEventListener('pointerup', (e) => {
      if (e.pointerType !== 'mouse') return;
      const btn = e.button;
      const state = TEMF.mouseButtons.get(String(btn));
      if (state) state.down = false;
      if (TEMF.wasm) TEMF.wasm.tmr_web_mouse_button(btn, 0);
    });

    for (const evName of ['pointercancel', 'pointerleave']) {
      canvas.addEventListener(evName, (e) => {
        if (e.pointerType !== 'mouse') return;
        for (const [btn, state] of TEMF.mouseButtons) state.down = false;
        if (TEMF.wasm) {
          for (let i = 0; i < 3; i++) TEMF.wasm.tmr_web_mouse_button(i, 0);
        }
      });
    }

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
    canvas.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });
    canvas.addEventListener('dragstart', (e) => e.preventDefault());

    // Touch pointers (up to 4 simultaneous slots).
    function allocateSlot(pointerId) {
      if (TEMF.touchPointerToSlot.has(pointerId)) return TEMF.touchPointerToSlot.get(pointerId);
      const used = new Set(TEMF.touchPointerToSlot.values());
      for (let i = 0; i < 4; i++) {
        if (!used.has(i)) {
          TEMF.touchPointerToSlot.set(pointerId, i);
          return i;
        }
      }
      return -1;
    }

    function releaseTouch(e, sendUp) {
      if (e.pointerType !== 'touch') return;
      const slot = TEMF.touchPointerToSlot.get(e.pointerId);
      if (slot === undefined) return;
      TEMF.touchSlots[slot].x = 0;
      TEMF.touchSlots[slot].y = 0;
      TEMF.touchPointerToSlot.delete(e.pointerId);
      if (sendUp && TEMF.wasm) TEMF.wasm.tmr_web_touch(slot, 0, 0, 0);
    }

    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      unlockAudio();
      if (typeof canvas.focus === 'function') canvas.focus();
      const slot = allocateSlot(e.pointerId);
      if (slot === -1) return;
      const p = mouseCoords(e);
      TEMF.touchSlots[slot].x = p.x;
      TEMF.touchSlots[slot].y = p.y;
      if (TEMF.wasm) TEMF.wasm.tmr_web_touch(slot, 1, p.x, p.y);
    });

    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch') return;
      const slot = TEMF.touchPointerToSlot.get(e.pointerId);
      if (slot === undefined) return;
      const p = mouseCoords(e);
      TEMF.touchSlots[slot].x = p.x;
      TEMF.touchSlots[slot].y = p.y;
      if (TEMF.wasm) TEMF.wasm.tmr_web_touch(slot, 1, p.x, p.y);
    });

    canvas.addEventListener('pointerup', (e) => releaseTouch(e, true));
    canvas.addEventListener('pointercancel', (e) => releaseTouch(e, true));
    canvas.addEventListener('pointerleave', (e) => releaseTouch(e, true));

    if (typeof canvas.focus === 'function') canvas.focus();
  }

  function keyDown(key) {
    if (typeof key === 'number') {
      if (key >= 0 && key <= 9) {
        return TEMF.keyPressed.has('digit' + key) || TEMF.keyPressed.has(String(key));
      }
      return TEMF.keyPressed.has(String(key).toLowerCase());
    }
    if (typeof key !== 'string') return false;
    if (key === ' ' || key === '') return TEMF.keyPressed.has(' ');
    const upper = key.trim().toUpperCase();
    let target;
    if (key.length === 1 && /[A-Za-z0-9]/.test(key)) target = key.toLowerCase();
    else if (KEY_ALIASES[upper]) target = KEY_ALIASES[upper];
    else target = key.trim().toLowerCase();
    return TEMF.keyPressed.has(target);
  }

  function mouseDown(btn) {
    const btnNum = typeof btn === 'number' ? btn : 0;
    let state = TEMF.mouseButtons.get(String(btnNum));
    if (!state) {
      state = { down: false };
      TEMF.mouseButtons.set(String(btnNum), state);
    }
    return state.down;
  }

  function touchSlotIsActive(idx) {
    for (const mapped of TEMF.touchPointerToSlot.values()) {
      if (mapped === idx) return true;
    }
    return false;
  }

  function getTouchSlot(id) {
    const idx = typeof id === 'number' ? id : 0;
    if (idx < 0 || idx >= 4 || !Number.isInteger(idx)) {
      throw new Error(`touch: invalid finger id ${id} (must be an integer 0-3)`);
    }
    if (!touchSlotIsActive(idx)) {
      throw new Error(`touch: no finger currently tracked at id ${idx}`);
    }
    return TEMF.touchSlots[idx];
  }

  // ============================================================
  // Geometry helpers (also exposed for JavaScript tool scenes)
  // ============================================================

  function hitbox(x, y, boxX, boxY, boxWidth, boxHeight) {
    if (typeof x !== 'number' || typeof y !== 'number' ||
        typeof boxX !== 'number' || typeof boxY !== 'number' ||
        typeof boxWidth !== 'number' || typeof boxHeight !== 'number') return false;
    if (!Number.isFinite(x) || !Number.isFinite(y) ||
        !Number.isFinite(boxX) || !Number.isFinite(boxY) ||
        !Number.isFinite(boxWidth) || !Number.isFinite(boxHeight)) return false;
    if (boxWidth <= 0 || boxHeight <= 0) return false;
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
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  // ============================================================
  // Telemetry (same tmg-perf message consumed by the TMG Profiler)
  // ============================================================

  function createPerfReporter() {
    return {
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
      update(now, frameStart, frameDelta, update, draw, render, peak) {
        if (!this.windowStart) this.windowStart = frameStart;
        this.frames++;
        this.frameMsSum += frameDelta;
        if (frameDelta > 0) {
          this.frameDeltas.push(frameDelta);
          if (this.frameDeltas.length > 120) this.frameDeltas.shift();
        }
        this.busyMs += performance.now() - frameStart;
        this.updateMs += update;
        this.drawMs += draw;
        this.renderMs += render;
        this.peakUpdateMs = Math.max(this.peakUpdateMs, peak.update || 0);
        this.peakDrawMs = Math.max(this.peakDrawMs, peak.draw || 0);
        this.peakRenderMs = Math.max(this.peakRenderMs, peak.render || 0);
        const end = performance.now();
        const elapsed = end - this.windowStart;
        if (elapsed < 500 || this.frames === 0) return;
        const frames = this.frames;
        const avgFrame = this.frameMsSum / frames;
        const delays = this.frameDeltas.slice().sort((a, b) => a - b);
        const p99 = delays.length ? delays[Math.min(delays.length - 1, Math.floor(delays.length * 0.99))] : avgFrame;
        const fps = frames * 1000 / elapsed;
        const low1Fps = p99 > 0 ? 1000 / p99 : fps;
        const heap = performance.memory && typeof performance.memory.usedJSHeapSize === 'number'
          ? Math.round((performance.memory.usedJSHeapSize / (1024 * 1024)) * 10) / 10
          : null;
        const message = {
          type: 'tmg-perf',
          fps,
          low1Fps,
          frameMs: avgFrame,
          drawCalls: TEMF.drawCalls || 0,
          jsHeapMb: heap,
          cpuPercent: Math.min(100, Math.round((this.busyMs / elapsed) * 1000) / 10),
          gpuPercent: Math.min(100, Math.round((this.renderMs / elapsed) * 1000) / 10),
          gpuFrameMs: this.renderMs / frames,
          gpuMemoryMb: Math.round((TEMF.textureBytes / (1024 * 1024)) * 10) / 10,
          gpuBackend: TEMF.mode === 'wasm' ? 'wasm' : 'canvas2d',
          gpuRenderer: TEMF.mode === 'wasm' ? 'TME WebAssembly + Canvas2D' : 'TME Tool Host Canvas2D',
          hotspots: [
            { name: 'update()', selfMs: this.updateMs / frames, totalMs: this.updateMs / frames, percent: avgFrame > 0 ? (this.updateMs / frames) / avgFrame * 100 : 0, calls: frames, peakMs: this.peakUpdateMs },
            { name: 'draw()', selfMs: this.drawMs / frames, totalMs: this.drawMs / frames, percent: avgFrame > 0 ? (this.drawMs / frames) / avgFrame * 100 : 0, calls: frames, peakMs: this.peakDrawMs },
            { name: 'render()', selfMs: this.renderMs / frames, totalMs: this.renderMs / frames, percent: avgFrame > 0 ? (this.renderMs / frames) / avgFrame * 100 : 0, calls: frames, peakMs: this.peakRenderMs },
          ],
        };
        try {
          if (window.parent && window.parent !== window) window.parent.postMessage(message, '*');
        } catch (e) {}
        this.windowStart = end;
        this.frames = 0;
        this.frameMsSum = 0;
        this.busyMs = 0;
        this.updateMs = 0;
        this.drawMs = 0;
        this.renderMs = 0;
        this.peakUpdateMs = 0;
        this.peakDrawMs = 0;
        this.peakRenderMs = 0;
      },
    };
  }

  // ============================================================
  // Visibility / fullscreen / resize / focus
  // ============================================================

  function setupWindowEvents() {
    window.addEventListener('resize', resizeCanvas);
    window.addEventListener('orientationchange', resizeCanvas);
    if (typeof ResizeObserver === 'function' && TEMF.canvas) {
      try { new ResizeObserver(resizeCanvas).observe(TEMF.canvas); } catch (e) {}
    }
    window.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('webkitfullscreenchange', onFullscreenChange);
    window.addEventListener('msfullscreenchange', onFullscreenChange);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) onFocusLost(); else onFocusGain();
    });
    window.addEventListener('blur', onFocusLost);
    window.addEventListener('focus', onFocusGain);
  }

  function onFullscreenChange() {
    if (TEMF.mode === 'wasm' && TEMF.wasm) {
      try { TEMF.wasm.tmr_web_fullscreen_changed(); } catch (e) {}
    } else if (TEMF.compat && TEMF.compat.fullscreenCallback) {
      TEMF.compat.fullscreenCallback();
    }
  }

  function onFocusLost() {
    TEMF.tabSwitched = true;
    if (TEMF.mode === 'wasm' && TEMF.wasm) {
      try { TEMF.wasm.tmr_web_focus_lost(); } catch (e) {}
    } else {
      releaseAllInput();
    }
    if (TEMF.audio) {
      TEMF.audio.focusMuted = true;
      TEMF.audio.applyGains();
    }
  }

  function onFocusGain() {
    if (TEMF.mode === 'wasm' && TEMF.wasm) {
      try { TEMF.wasm.tmr_web_focus_gain(); } catch (e) {}
    } else {
      releaseAllInput();
    }
    if (TEMF.audio) {
      TEMF.audio.focusMuted = false;
      TEMF.audio.applyGains();
    }
  }

  function requestFullscreen() {
    const el = document.documentElement;
    const fn = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
    if (fn) {
      try { const p = fn.call(el); if (p && p.catch) p.catch(() => {}); } catch (e) {}
    }
  }

  function exitFullscreen() {
    const fn = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
    if (fn) {
      try { const p = fn.call(document); if (p && p.catch) p.catch(() => {}); } catch (e) {}
    }
  }

  // ============================================================
  // WASI shim for the TMR VM wasm module
  // ============================================================

  function createWasiShim() {
    let memory = null;
    let clockCounter = 0n;
    const fds = new Map();
    let nextFd = 100;

    function dv() { return new DataView(memory.buffer); }
    function bytes() { return new Uint8Array(memory.buffer); }
    function readPath(ptr, len) {
      return textDecoder.decode(new Uint8Array(memory.buffer, ptr, len));
    }
    function fillRandom(ptr, len) {
      const out = new Uint8Array(memory.buffer, ptr, len);
      try {
        if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
          crypto.getRandomValues(out);
          return;
        }
      } catch (e) {}
      for (let i = 0; i < out.length; i++) out[i] = (Math.random() * 256) | 0;
    }

    const imports = {
      clock_time_get(_id, _precision, ptr) {
        const now = BigInt(Date.now()) * 1000000n + BigInt(Math.floor((performance.now() % 1000) * 1000000)) + BigInt(clockCounter++);
        dv().setBigUint64(ptr, now, true);
        return 0;
      },
      clock_res_get(_id, ptr) {
        dv().setBigUint64(ptr, 1000n, true);
        return 0;
      },
      fd_write(fd, iovsPtr, iovsLen, nwrittenPtr) {
        const d = dv();
        let total = 0;
        let text = '';
        for (let i = 0; i < iovsLen; i++) {
          const ptr = d.getUint32(iovsPtr + i * 8, true);
          const len = d.getUint32(iovsPtr + i * 8 + 4, true);
          text += textDecoder.decode(new Uint8Array(memory.buffer, ptr, len));
          total += len;
        }
        if (text) {
          if (typeof window.__TEMF_ON_PRINT__ === 'function') {
            try { window.__TEMF_ON_PRINT__(text, fd); } catch (e) {}
          }
          if (fd === 2) console.error('[TME] ' + text.replace(/\n$/, ''));
          else console.log(text.replace(/\n$/, ''));
        }
        dv().setUint32(nwrittenPtr, total, true);
        return 0;
      },
      fd_read(fd, iovsPtr, iovsLen, nreadPtr) {
        const desc = fds.get(fd);
        if (desc !== 'urandom') return 8;
        const d = dv();
        let total = 0;
        for (let i = 0; i < iovsLen; i++) {
          const ptr = d.getUint32(iovsPtr + i * 8, true);
          const len = d.getUint32(iovsPtr + i * 8 + 4, true);
          fillRandom(ptr, len);
          total += len;
        }
        dv().setUint32(nreadPtr, total, true);
        return 0;
      },
      fd_close(fd) {
        fds.delete(fd);
        return 0;
      },
      fd_fdstat_get(fd, ptr) {
        const d = dv();
        for (let i = 0; i < 24; i++) d.setUint8(ptr + i, 0);
        d.setUint8(ptr, 2); // character device
        return 0;
      },
      fd_prestat_get() { return 8; },
      fd_prestat_dir_name() { return 8; },
      fd_seek() { return 70; },
      path_open(_dirfd, _dirflags, pathPtr, pathLen, _oflags, _rightsBase, _rightsInheriting, _fdflags, openedFdPtr) {
        const path = readPath(pathPtr, pathLen);
        if (path === '/dev/urandom' || path === 'urandom' || path.endsWith('/urandom')) {
          const fd = nextFd++;
          fds.set(fd, 'urandom');
          dv().setUint32(openedFdPtr, fd, true);
          return 0;
        }
        return 44;
      },
      proc_exit(code) {
        throw new Error('WASM exited with code ' + code);
      },
      random_get(ptr, len) {
        fillRandom(ptr, len);
        return 0;
      },
      poll_oneoff() { return 0; },
      sched_yield() { return 0; },
      environ_sizes_get(countPtr, sizePtr) {
        dv().setUint32(countPtr, 0, true);
        dv().setUint32(sizePtr, 0, true);
        return 0;
      },
      environ_get() { return 0; },
      args_sizes_get(countPtr, sizePtr) {
        dv().setUint32(countPtr, 0, true);
        dv().setUint32(sizePtr, 0, true);
        return 0;
      },
      args_get() { return 0; },
    };

    return {
      imports,
      attach(instance) { memory = instance.exports.memory; },
    };
  }

  // ============================================================
  // WASM game mode
  // ============================================================

  function readCString(ptr, lenHint) {
    const wasm = TEMF.wasm;
    if (!wasm || !ptr) return '';
    const view = new Uint8Array(wasm.memory.buffer);
    let end = ptr;
    while (end < view.length && view[end] !== 0) end++;
    return textDecoder.decode(view.subarray(ptr, lenHint ? Math.min(end, ptr + lenHint) : end));
  }

  async function initWasmGame(wasmRelativePath) {
    TEMF.mode = 'wasm';
    initCanvas();
    TEMF.audio = createAudioHost();
    TEMF.preload = createPreloadHost();
    TEMF.perf = createPerfReporter();
    setupWindowEvents();
    initInput();

    const wasmUrl = new URL(wasmRelativePath, new URL('./', location.href)).href;
    const response = await fetch(wasmUrl);
    if (!response.ok) throw new Error('Failed to load ' + wasmRelativePath + ' (' + response.status + ')');
    const buffer = await response.arrayBuffer();
    const module = await WebAssembly.compile(buffer);
    const tslbSections = WebAssembly.Module.customSections(module, 'tslb');
    const fontSections = WebAssembly.Module.customSections(module, 'font');
    if (!tslbSections.length) throw new Error('game.wasm is missing the compiled TSLB code section');
    const tslbBytes = new Uint8Array(tslbSections[0]);
    const fontBytes = fontSections.length ? new Uint8Array(fontSections[0]) : new Uint8Array(0);

    const wasi = createWasiShim();
    const env = {
      js_rect(x, y, w, h, r, g, b, a, rotation, scale) {
        drawRect(x, y, w, h, r, g, b, a, rotation, scale);
      },
      js_image(pathPtr, x, y, rotation, scale, alpha, cropX, cropY, cropEndX, cropEndY) {
        drawImagePath(readCString(pathPtr), x, y, rotation, scale, alpha, cropX, cropY, cropEndX, cropEndY);
      },
      js_glyph(x, y, w, h, u0, v0, u1, v1, r, g, b, a) {
        drawGlyph(x, y, w, h, u0, v0, u1, v1, r, g, b, a);
      },
      js_fps() {},
      js_fullscreen(on) { if (on) requestFullscreen(); else exitFullscreen(); },
      js_unload(pathPtr) {
        const path = readCString(pathPtr);
        if (path === '_font/kanit.png') return 0;
        let removed = false;
        if (TEMF.images.has(path)) {
          TEMF.images.delete(path);
          TEMF.imagePromises.delete(path);
          removed = true;
        }
        if (TEMF.audio.unload(path)) removed = true;
        return removed ? 1 : 0;
      },
      js_preload_begin() { TEMF.preload.begin(); },
      js_preload(pathPtr) { return TEMF.preload.add(readCString(pathPtr)) ? 1 : 0; },
      js_preload_done(reset) { return TEMF.preload.done(!!reset) ? 1 : 0; },
      js_preload_failed() { return TEMF.preload.failed() ? 1 : 0; },
      js_audio_play(pathPtr, typePtr, loop) {
        TEMF.audio.syncWasm();
        TEMF.audio.play(readCString(pathPtr), readCString(typePtr), !!loop);
      },
      js_audio_stop(targetPtr) { TEMF.audio.stop(readCString(targetPtr)); },
      js_audio_pause() { TEMF.audio.pause(); },
      js_audio_resume() { TEMF.audio.resume(); },
      js_log(level, textPtr) {
        const text = readCString(textPtr);
        if (level >= 2) console.error('[TME] ' + text);
        else console.warn('[TME] ' + text);
      },
    };
    const imports = {
      env,
      wasi_snapshot_preview1: wasi.imports,
      wasi_unstable: wasi.imports,
    };
    const instance = await WebAssembly.instantiate(module, imports);
    const wasm = instance.exports;
    wasi.attach(instance);
    TEMF.wasm = wasm;
    if (typeof wasm._initialize === 'function') wasm._initialize();

    const tslbPtr = wasm.tmr_web_alloc(tslbBytes.length);
    if (!tslbPtr) throw new Error('WASM out of memory for TSLB');
    new Uint8Array(wasm.memory.buffer, tslbPtr, tslbBytes.length).set(tslbBytes);
    let fontPtr = 0;
    if (fontBytes.length) {
      fontPtr = wasm.tmr_web_alloc(fontBytes.length);
      if (!fontPtr) { wasm.tmr_web_free(tslbPtr); throw new Error('WASM out of memory for font table'); }
      new Uint8Array(wasm.memory.buffer, fontPtr, fontBytes.length).set(fontBytes);
    }

    // Load the baked glyph atlas before starting the loop so the first frames
    // already have text available. A missing/placeholder atlas is non-fatal.
    try { await loadImage('_font/kanit.png'); } catch (e) { /* handled per draw */ }

    resizeCanvas();
    const ok = wasm.tmr_web_init(tslbPtr, tslbBytes.length, fontPtr, fontBytes.length, TEMF.canvas.width, TEMF.canvas.height);
    wasm.tmr_web_free(tslbPtr);
    if (fontPtr) wasm.tmr_web_free(fontPtr);
    if (!ok) throw new Error(readCString(wasm.tmr_web_error()));

    // Start the fixed-step loop.
    let lastTime = performance.now();
    let accumulator = 0;
    const run = (now) => {
      if (TEMF.mode !== 'wasm' || !TEMF.wasm) return;
      const elapsed = Math.min(Math.max((now - lastTime) / 1000, 0), 0.25);
      lastTime = now;
      accumulator += elapsed;
      const frameStart = performance.now();
      const frameDelta = TEMF.perf.lastFrameAt ? Math.max(0, now - TEMF.perf.lastFrameAt) : 0;
      TEMF.perf.lastFrameAt = now;
      let updateMs = 0, drawMs = 0, renderMs = 0;
      let peakUpdate = 0, peakDraw = 0, peakRender = 0;
      if (!wasm.tmr_web_vm_step(now)) {
        console.error('TMR runtime error: ' + readCString(wasm.tmr_web_error()));
        TEMF.mode = 'error';
        return;
      }
      let fps = 60;
      try { fps = wasm.tmr_web_target_fps() || 60; } catch (e) {}
      if (fps < 1) fps = 1;
      if (fps > 240) fps = 240;
      const step = 1 / fps;
      let steps = 0;
      while (accumulator >= step && steps < 32) {
        TEMF.audio.syncWasm();
        const t0 = performance.now();
        clearCanvas();
        const okUpdate = wasm.tmr_web_update(step);
        const t1 = performance.now();
        if (!okUpdate) {
          console.error('TMR runtime error: ' + readCString(wasm.tmr_web_error()));
          TEMF.mode = 'error';
          return;
        }
        const okDraw = wasm.tmr_web_draw();
        const t2 = performance.now();
        if (!okDraw) {
          console.error('TMR runtime error: ' + readCString(wasm.tmr_web_error()));
          TEMF.mode = 'error';
          return;
        }
        const u = t1 - t0;
        const d = t2 - t1;
        updateMs += u;
        drawMs += d;
        renderMs += d;
        peakUpdate = Math.max(peakUpdate, u);
        peakDraw = Math.max(peakDraw, d);
        peakRender = Math.max(peakRender, d);
        accumulator -= step;
        steps++;
      }
      TEMF.audio.syncWasm();
      TEMF.perf.update(now, frameStart, frameDelta, updateMs, drawMs, renderMs,
        { update: peakUpdate, draw: peakDraw, render: peakRender });
      window.requestAnimationFrame(run);
    };
    window.requestAnimationFrame(run);
  }

  // ============================================================
  // Tool/compat mode (JavaScript scenes such as Sound Tool)
  // ============================================================

  async function loadCompatFont() {
    if (TEMF.font) return TEMF.font;
    if (!TEMF.fontLoading) {
      TEMF.fontLoading = (async () => {
        try {
          const mod = await import(assetUrl('_font/kanit.js'));
          if (!mod || !mod.TEMF_FONT) throw new Error('invalid font table');
          TEMF.font = mod.TEMF_FONT;
        } catch (err) {
          console.warn('TME font data unavailable:', err.message);
          TEMF.font = null;
        }
        return TEMF.font;
      })();
    }
    return TEMF.fontLoading;
  }

  function fontGroups(text) {
    const chars = Array.from(text);
    const out = [];
    let i = 0;
    while (i < chars.length) {
      let found = null;
      for (let len = Math.min(3, chars.length - i); len >= 1; len--) {
        const key = chars.slice(i, i + len).join('');
        if (TEMF.font && TEMF.font.groups[key]) {
          found = { key, len };
          break;
        }
      }
      if (found) { out.push(found); i += found.len; }
      else { out.push({ key: chars[i], len: 1 }); i++; }
    }
    return out;
  }

  function measureLine(line, scale) {
    const f = TEMF.font;
    let width = 0;
    for (const { key, len } of fontGroups(line)) {
      const run = f.groups[key];
      if (run) {
        for (const entry of run) width += entry[1] * scale;
      } else {
        const ch = Array.from(line).slice(0, len).join('');
        const single = f.groups[ch];
        if (single) for (const entry of single) width += entry[1] * scale;
        else width += f.size * 0.6 * scale;
      }
    }
    return width;
  }

  function compatText(str, x, y, size, color) {
    const f = TEMF.font;
    if (!f) return;
    const value = String(str == null ? '' : str);
    const fontSize = (typeof size === 'number' && size > 0) ? size : 16;
    const scale = fontSize / f.size;
    const rgba = parseColor(color || '#ffffff');
    const lines = value.split('\n');
    let baselineY = y + f.baseline * scale;
    for (const line of lines) {
      let penX = x;
      for (const { key, len } of fontGroups(line)) {
        let run = f.groups[key];
        if (!run) {
          const ch = Array.from(line).slice(0, len).join('');
          run = f.groups[ch] || [];
        }
        for (const [gid, adv, xoff, yoff] of run) {
          const glyph = f.glyphs[String(gid)];
          if (glyph) {
            const [gx, gy, gw, gh, left, top] = glyph;
            if (gw > 0 && gh > 0) {
              drawGlyph(
                penX + (xoff + left) * scale,
                baselineY - (yoff + top) * scale,
                gw * scale,
                gh * scale,
                gx / f.atlasWidth,
                gy / f.atlasHeight,
                (gx + gw) / f.atlasWidth,
                (gy + gh) / f.atlasHeight,
                rgba[0], rgba[1], rgba[2], rgba[3]
              );
            }
          }
          penX += adv * scale;
        }
      }
      baselineY += f.lineHeight * scale;
    }
  }

  function compatTextWidth(str, size) {
    const f = TEMF.font;
    if (!f) return 0;
    const fontSize = (typeof size === 'number' && size > 0) ? size : 16;
    const scale = fontSize / f.size;
    let maxWidth = 0;
    for (const line of String(str == null ? '' : str).split('\n')) {
      maxWidth = Math.max(maxWidth, measureLine(line, scale));
    }
    return maxWidth;
  }

  function setupCompatGlobals() {
    const compat = {
      game: null,
      fps: 60,
      step: 1 / 60,
      accumulator: 0,
      lastTime: 0,
      started: false,
      ready: null,
      fullscreenCallback: null,
    };
    TEMF.compat = compat;
    TEMF.audio = createAudioHost();
    TEMF.preload = createPreloadHost();
    TEMF.perf = createPerfReporter();

    function startLoop() {
      if (compat.started) return;
      compat.started = true;
      compat.lastTime = performance.now();
      const loop = (now) => {
        const elapsed = Math.min(Math.max((now - compat.lastTime) / 1000, 0), 0.25);
        compat.lastTime = now;
        compat.accumulator += elapsed;
        const frameStart = performance.now();
        const frameDelta = TEMF.perf.lastFrameAt ? Math.max(0, now - TEMF.perf.lastFrameAt) : 0;
        TEMF.perf.lastFrameAt = now;
        let updateMs = 0, drawMs = 0, peakUpdate = 0, peakDraw = 0;
        while (compat.accumulator >= compat.step) {
          const t0 = performance.now();
          if (compat.game && typeof compat.game.update === 'function') compat.game.update(compat.step);
          const t1 = performance.now();
          clearCanvas();
          if (compat.game && typeof compat.game.draw === 'function') compat.game.draw();
          const t2 = performance.now();
          const u = t1 - t0;
          const d = t2 - t1;
          updateMs += u;
          drawMs += d;
          peakUpdate = Math.max(peakUpdate, u);
          peakDraw = Math.max(peakDraw, d);
          compat.accumulator -= compat.step;
        }
        TEMF.perf.update(now, frameStart, frameDelta, updateMs, drawMs, 0,
          { update: peakUpdate, draw: peakDraw, render: 0 });
        window.requestAnimationFrame(loop);
      };
      window.requestAnimationFrame(loop);
    }

    function setGame(gameObj) {
      compat.game = gameObj || {};
      compat.ready.then(startLoop);
    }

    function setFps(value) {
      compat.fps = value || 60;
      compat.step = 1 / compat.fps;
    }

    function requestFs() { requestFullscreen(); }
    function exitFs() { exitFullscreen(); }
    function setFsCallback(cb) { compat.fullscreenCallback = cb; }
    function tabSwitched(reset) {
      if (reset === false) { TEMF.tabSwitched = false; return false; }
      return !!TEMF.tabSwitched;
    }

    function preloadCompat(resources) {
      const paths = [];
      TEMF.preload.begin();
      if (resources) {
        if (typeof resources === 'string') paths.push(resources);
        else if (Array.isArray(resources)) {
          for (const item of resources) {
            if (typeof item === 'string') paths.push(item);
            else if (item && typeof item === 'object') {
              if (item.images) for (const p of item.images) paths.push(p);
              if (item.audio) for (const p of item.audio) paths.push(p);
              if (item.path) paths.push(item.path);
            }
          }
        }
      }
      for (const path of paths) TEMF.preload.add(path);
    }

    function unloadCompat(path) {
      if (!path || typeof path !== 'string') throw new Error('unload(): invalid path');
      if (TEMF.images.has(path)) {
        TEMF.images.delete(path);
        TEMF.imagePromises.delete(path);
        return;
      }
      if (TEMF.audio.unload(path)) return;
      throw new Error(`unload(): image not found "${path}"`);
    }

    function drawImageCompat(path, x, y, rotation, scale, alpha, cropX, cropY, cropEndX, cropEndY) {
      const optRotation = typeof rotation === 'number' ? rotation : 0;
      const optScale = typeof scale === 'number' ? scale : 1;
      const optAlpha = (alpha !== undefined && alpha !== null) ? alpha : 1;
      const optCropX = typeof cropX === 'number' ? cropX : 0;
      const optCropY = typeof cropY === 'number' ? cropY : 0;
      const optCropEndX = typeof cropEndX === 'number' ? cropEndX : 0;
      const optCropEndY = typeof cropEndY === 'number' ? cropEndY : 0;
      drawImagePath(path, x, y, optRotation, optScale, optAlpha, optCropX, optCropY, optCropEndX, optCropEndY);
    }

    const mouse = {
      get x() { return TEMF.mouseX; },
      get y() { return TEMF.mouseY; },
      down(btn) { return mouseDown(btn); },
    };

    const touch = {
      exists(id) {
        const idx = typeof id === 'number' ? id : 0;
        if (idx < 0 || idx >= 4 || !Number.isInteger(idx)) return false;
        return touchSlotIsActive(idx);
      },
      down(id) {
        const idx = typeof id === 'number' ? id : 0;
        if (idx < 0 || idx >= 4 || !Number.isInteger(idx)) return false;
        return touchSlotIsActive(idx);
      },
      x(id) { return getTouchSlot(id).x; },
      y(id) { return getTouchSlot(id).y; },
    };

    const audio = {
      play(path, type, loop) {
        if (!path || !type) return;
        if (type === 'sfx') { if (!TEMF.audio.ctx) TEMF.audio.init(); TEMF.audio.playSfx(path, loop); }
        else if (type === 'bgm') {
          if (!TEMF.audio.ctx) TEMF.audio.init();
          TEMF.audio.playBgm(path, loop !== false);
        }
      },
      stop(typeOrPath) {
        if (typeof typeOrPath === 'string') TEMF.audio.stop(typeOrPath);
        else TEMF.audio.stop('bgm');
      },
      pause() { TEMF.audio.pause(); },
      resume() { TEMF.audio.resume(); },
      get volume() { return TEMF.audio.volume; },
      set volume(v) { TEMF.audio.setMix(v, TEMF.audio.sfxVolume, TEMF.audio.bgmVolume, TEMF.audio.mutedSfx, TEMF.audio.mutedBgm); },
      get sfxVolume() { return TEMF.audio.sfxVolume; },
      set sfxVolume(v) { TEMF.audio.setMix(TEMF.audio.volume, v, TEMF.audio.bgmVolume, TEMF.audio.mutedSfx, TEMF.audio.mutedBgm); },
      get bgmVolume() { return TEMF.audio.bgmVolume; },
      set bgmVolume(v) { TEMF.audio.setMix(TEMF.audio.volume, TEMF.audio.sfxVolume, v, TEMF.audio.mutedSfx, TEMF.audio.mutedBgm); },
      get mutedSfx() { return TEMF.audio.mutedSfx; },
      set mutedSfx(v) { TEMF.audio.setMix(TEMF.audio.volume, TEMF.audio.sfxVolume, TEMF.audio.bgmVolume, !!v, TEMF.audio.mutedBgm); },
      get mutedBgm() { return TEMF.audio.mutedBgm; },
      set mutedBgm(v) { TEMF.audio.setMix(TEMF.audio.volume, TEMF.audio.sfxVolume, TEMF.audio.bgmVolume, TEMF.audio.mutedSfx, !!v); },
    };

    window.setGame = setGame;
    window.fps = setFps;
    window.getCanvasSize = () => ({ width: TEMF.canvas ? TEMF.canvas.width : 0, height: TEMF.canvas ? TEMF.canvas.height : 0 });
    window.requestFullscreen = requestFs;
    window.exitFullscreen = exitFs;
    window.setFullscreenCallback = setFsCallback;
    window.hasTabSwitched = tabSwitched;
    window.unload = unloadCompat;
    window.rect = function(x, y, width, height, color, rotation, scale, alpha) {
      const rgba = parseColor(color);
      const optRotation = typeof rotation === 'number' ? rotation : 0;
      const optScale = typeof scale === 'number' ? scale : 1;
      const optAlpha = (alpha !== undefined && alpha !== null) ? alpha : rgba[3];
      drawRect(x, y, width, height, rgba[0], rgba[1], rgba[2], optAlpha, optRotation, optScale);
    };
    window.image = drawImageCompat;
    window.text = compatText;
    window.textWidth = compatTextWidth;
    window.key = keyDown;
    window.hitbox = hitbox;
    window.checkhit = checkhit;
    window.mouse = mouse;
    window.touch = touch;
    window.audio = audio;
    window.preload = preloadCompat;
    window.checkpreload = (reset) => {
      if (reset === false) { TEMF.preload.done(true); return false; }
      return TEMF.preload.done(false);
    };
    window.preloadfailed = () => TEMF.preload.failed();

    compat.ready = (async () => {
      initCanvas();
      setupWindowEvents();
      initInput();
      await loadCompatFont();
      try { await loadImage('_font/kanit.png'); } catch (e) {}
      resizeCanvas();
    })();
  }

  // ============================================================
  // Bootstrap
  // ============================================================

  const runtimeScript = findRuntimeScript();
  TEMF.baseUrl = findBaseUrl(runtimeScript);
  const gameEntry = runtimeScript && (runtimeScript.dataset.game || runtimeScript.getAttribute('data-game'));
  window.TEMF = TEMF;

  if (gameEntry) {
    initWasmGame(gameEntry).catch((err) => {
      TEMF.mode = 'error';
      console.error('TEMF initialization failed:', err);
    });
  } else {
    TEMF.mode = 'tool';
    setupCompatGlobals();
  }
})();
