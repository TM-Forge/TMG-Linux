// TMG Studio — Performance Profiler (FPS / RAM / CPU / GPU / Per-Function Code Breakdown)
(function () {
  'use strict';

  const MAX_HISTORY = 120;
  const state = {
    paused: false,
    hudVisible: false,
    sys: { cpuPercent: null, memory: { usedMb: 0, totalMb: 0, usedPercent: 0, processRssMb: 0 }, app: { cpuPercent: null, memoryMb: 0, processCount: 0 }, gpu: {} },
    frame: {
      fps: 0,
      low1Fps: 0,
      frameMs: 0,
      maxSpikeMs: 0,
      drawCalls: 0,
      jsHeapMb: null,
      hotspots: [],
    },
    history: [],
    es: null,
  };

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function formatNum(v, digits = 1) {
    return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '--';
  }

  // Build Compact HUD Overlay (toggled with F3)
  const hud = el('div', 'tmg-perf-hud');
  hud.id = 'tmg-perf-hud';
  hud.style.display = 'none';
  document.body.appendChild(hud);

  function renderHud() {
    if (!state.hudVisible) {
      hud.style.display = 'none';
      return;
    }
    hud.style.display = 'flex';
    const gpuText = state.sys.gpu?.utilPercent !== null && state.sys.gpu?.utilPercent !== undefined
      ? `${state.sys.gpu.utilPercent}%`
      : '--';
    // CPU and RAM show only what the TMG app/preview processes use, never the
    // whole machine's busy CPU or total/used system memory.
    const app = state.sys.app || {};
    const cpuValue = app.cpuPercent != null ? app.cpuPercent : state.sys.cpuPercent;
    const ramValue = app.memoryMb != null && app.memoryMb > 0
      ? app.memoryMb
      : (state.frame.jsHeapMb != null ? state.frame.jsHeapMb : (state.sys.memory?.processRssMb || 0));
    hud.textContent =
      `FPS ${Math.round(state.frame.fps)} (${formatNum(state.frame.frameMs)}ms) | ` +
      `CPU ${formatNum(cpuValue, 0)}% | GPU ${gpuText} | RAM ${formatNum(ramValue, 0)} MB | Draw ${state.frame.drawCalls}`;
  }

  // Build Profiler Panel UI
  let cardsEl = null;
  let canvasEl = null;
  let tbodyEl = null;
  let pauseBtn = null;
  let hudBtn = null;

  function mountProfilerUi() {
    const root = document.getElementById('profiler-root');
    if (!root || root._mounted) return;
    root._mounted = true;

    const toolbar = el('div', 'prof-toolbar');
    pauseBtn = el('button', 'console-clear-btn', 'Pause');
    pauseBtn.addEventListener('click', () => {
      state.paused = !state.paused;
      pauseBtn.textContent = state.paused ? 'Resume' : 'Pause';
    });

    const resetBtn = el('button', 'console-clear-btn', 'Reset Peak');
    resetBtn.addEventListener('click', () => {
      state.frame.maxSpikeMs = 0;
      state.history = [];
      for (const h of state.frame.hotspots) h.peakMs = 0;
      renderPanel();
    });

    hudBtn = el('button', 'console-clear-btn', 'HUD (F3)');
    hudBtn.addEventListener('click', () => {
      state.hudVisible = !state.hudVisible;
      hudBtn.classList.toggle('active', state.hudVisible);
      renderHud();
    });

    const exportBtn = el('button', 'console-clear-btn', 'Export JSON');
    exportBtn.addEventListener('click', () => {
      const payload = JSON.stringify({ sys: state.sys, frame: state.frame, history: state.history }, null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tmg-profile-${Date.now()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    toolbar.append(pauseBtn, resetBtn, hudBtn, exportBtn);

    cardsEl = el('div', 'prof-cards');
    canvasEl = el('canvas', 'prof-graph');
    canvasEl.width = 480;
    canvasEl.height = 68;

    const tableWrap = el('div', 'prof-table-wrap');
    const table = el('table', 'prof-table');
    const thead = document.createElement('thead');
    const tr = document.createElement('tr');
    for (const col of ['Function / Section', 'Self (ms)', 'Total (ms)', '% Frame', 'Calls/f', 'Peak (ms)']) {
      tr.appendChild(el('th', '', col));
    }
    thead.appendChild(tr);
    tbodyEl = document.createElement('tbody');
    table.append(thead, tbodyEl);
    tableWrap.appendChild(table);

    root.append(toolbar, cardsEl, canvasEl, tableWrap);
    renderPanel();
  }

  function renderGraph() {
    if (!canvasEl) return;
    const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const w = canvasEl.width;
    const h = canvasEl.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#111111';
    ctx.fillRect(0, 0, w, h);

    // 16.67ms (60 FPS) & 33.33ms (30 FPS) reference lines
    const maxMs = 40;
    const y60 = h - (16.67 / maxMs) * h;
    const y30 = h - (33.33 / maxMs) * h;
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.moveTo(0, y60); ctx.lineTo(w, y60);
    ctx.moveTo(0, y30); ctx.lineTo(w, y30);
    ctx.stroke();

    if (state.history.length === 0) return;
    const barW = w / MAX_HISTORY;
    for (let i = 0; i < state.history.length; i += 1) {
      const ms = state.history[i];
      const barH = Math.min(h, (ms / maxMs) * h);
      ctx.fillStyle = ms > 33.33 ? '#e53e3e' : ms > 16.67 ? '#ff9100' : '#4caf50';
      ctx.fillRect(i * barW, h - barH, Math.max(1, barW - 1), barH);
    }
  }

  function renderPanel() {
    if (!cardsEl || !tbodyEl) return;
    const gpu = state.sys.gpu || {};
    const mem = state.sys.memory || {};
    const app = state.sys.app || {};
    const gpuSub = [
      gpu.vramUsedMb != null ? `${gpu.vramUsedMb}/${gpu.vramTotalMb || '?'} MB VRAM` : null,
      gpu.tempC != null ? `${gpu.tempC} C` : null,
    ].filter(Boolean).join(' · ') || 'DRM sysfs';
    const appCpu = app.cpuPercent != null ? app.cpuPercent : state.sys.cpuPercent;
    const appRam = app.memoryMb != null && app.memoryMb > 0
      ? app.memoryMb
      : (mem.processRssMb || 0);
    const appProcSub = app.processCount ? `App · ${app.processCount} proc` : 'App usage';

    const items = [
      { label: 'FPS', val: `${Math.round(state.frame.fps)}`, sub: `1% low ${Math.round(state.frame.low1Fps)} · ${formatNum(state.frame.frameMs)}ms` },
      { label: 'CPU', val: `${formatNum(appCpu, 1)}%`, sub: `${appProcSub} · Spike ${formatNum(state.frame.maxSpikeMs)}ms` },
      { label: 'GPU', val: gpu.utilPercent != null ? `${gpu.utilPercent}%` : '--', sub: gpuSub },
      { label: 'RAM', val: `${formatNum(appRam, 1)} MB`, sub: `${appProcSub}${state.frame.jsHeapMb != null ? ` · JS ${formatNum(state.frame.jsHeapMb, 0)} MB` : ''}` },
      { label: 'Draw Calls', val: `${state.frame.drawCalls}`, sub: 'per frame' },
    ];

    cardsEl.textContent = '';
    for (const c of items) {
      const card = el('div', 'prof-card');
      card.append(el('div', 'prof-card-label', c.label), el('div', 'prof-card-val', c.val), el('div', 'prof-card-sub', c.sub));
      cardsEl.appendChild(card);
    }

    renderGraph();

    tbodyEl.textContent = '';
    if (!state.frame.hotspots.length) {
      const tr = document.createElement('tr');
      const td = el('td', 'prof-empty', 'Run game preview to collect per-function timing hotspots.');
      td.colSpan = 6;
      tr.appendChild(td);
      tbodyEl.appendChild(tr);
      return;
    }

    const sorted = [...state.frame.hotspots].sort((a, b) => b.selfMs - a.selfMs).slice(0, 30);
    for (const row of sorted) {
      const tr = document.createElement('tr');
      tr.append(
        el('td', 'prof-fn', row.name),
        el('td', 'prof-num', formatNum(row.selfMs, 2)),
        el('td', 'prof-num', formatNum(row.totalMs, 2)),
        el('td', 'prof-num', `${formatNum(row.percent, 1)}%`),
        el('td', 'prof-num', String(row.calls || 0)),
        el('td', 'prof-num', formatNum(row.peakMs, 2)),
      );
      tbodyEl.appendChild(tr);
    }
  }

  // Connect to /api/perf/stream SSE for Linux CPU/RAM/GPU telemetry
  function startSystemStream() {
    if (state.es) return;
    try {
      const es = new EventSource('/api/perf/stream');
      es.onmessage = (ev) => {
        if (state.paused) return;
        try {
          state.sys = JSON.parse(ev.data);
          renderHud();
          renderPanel();
        } catch { /* ignore */ }
      };
      es.onerror = () => { /* auto-reconnect */ };
      state.es = es;
    } catch { /* ignore */ }
  }

  // Receive frame & code hotspot telemetry from Preview iframe
  window.addEventListener('message', (ev) => {
    if (state.paused || !ev.data || ev.data.type !== 'tmg-perf') return;
    const d = ev.data;
    state.frame.fps = d.fps || 0;
    state.frame.low1Fps = d.low1Fps || 0;
    state.frame.frameMs = d.frameMs || 0;
    state.frame.maxSpikeMs = Math.max(state.frame.maxSpikeMs, d.frameMs || 0);
    state.frame.drawCalls = d.drawCalls || 0;
    state.frame.jsHeapMb = typeof d.jsHeapMb === 'number' ? d.jsHeapMb : null;
    if (Array.isArray(d.hotspots)) state.frame.hotspots = d.hotspots;
    if (d.frameMs > 0) {
      state.history.push(d.frameMs);
      if (state.history.length > MAX_HISTORY) state.history.shift();
    }
    renderHud();
    renderPanel();
  });

  // F3 toggles compact HUD overlay
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'F3') {
      ev.preventDefault();
      state.hudVisible = !state.hudVisible;
      if (hudBtn) hudBtn.classList.toggle('active', state.hudVisible);
      renderHud();
    }
  });

  document.addEventListener('DOMContentLoaded', () => {
    mountProfilerUi();
    startSystemStream();
  });
  if (document.readyState !== 'loading') {
    mountProfilerUi();
    startSystemStream();
  }
})();
