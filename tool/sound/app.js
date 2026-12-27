// SPDX-License-Identifier: GPL-3.0-or-later
// Owner: Time And Time Studio
import { openProjectState } from '../shared/project-state.js';
import { bindMenus } from '../shared/menus.js';
import { VoiceDenoiser } from './voice-denoiser.js';

const Core = window.TmgSoundCore;
const Engines = window.TmgSynthEngines;
const $ = (id) => document.getElementById(id);
const projectState = await openProjectState('.sound-session.json', { discard: ['tmg-sound-workspace'] });

const TRACK_COLORS = ['#ff8c00', '#4fc1ff', '#7bd88f', '#d38bff', '#ff6b9d', '#e8c84a', '#56d4c8'];
const ROW_H = 16;
const LABEL_W = 46;
const LOW_MIDI = 36;
const HIGH_MIDI = 96;
const KEYBOARD_MAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16, "'": 17 };

const PARAM_SPECS = {
  karplus: [
    ['brightness', 'Brightness', 0, 1, 0.01], ['damping', 'Damping', 0.95, 0.9999, 0.0001],
    ['loopGain', 'Decay', 0.9, 0.99999, 0.0001], ['pluckPos', 'Pluck pos', 0.05, 0.95, 0.01],
    ['attack', 'Attack', 0.001, 0.5, 0.001], ['decay', 'Decay time', 0.01, 2, 0.01],
    ['sustain', 'Sustain', 0, 1, 0.01], ['release', 'Release', 0.01, 2, 0.01], ['gain', 'Gain', 0, 1.5, 0.01],
  ],
  bowed: [
    ['brightness', 'Brightness', 0, 1, 0.01], ['body', 'Body', 200, 3000, 10],
    ['bow', 'Bow', 0, 1, 0.01], ['decayAmt', 'Ring', 0.9, 0.9999, 0.0001],
    ['vibrato', 'Vibrato', 0, 3, 0.01], ['attack', 'Attack', 0.001, 0.8, 0.001],
    ['release', 'Release', 0.01, 1.5, 0.01], ['gain', 'Gain', 0, 1.5, 0.01],
  ],
  wind: [
    ['brightness', 'Brightness', 0, 1, 0.01], ['formant', 'Formant', 300, 3000, 10],
    ['breath', 'Breath', 0, 1, 0.01], ['reed', 'Reed', 0, 1, 0.01],
    ['decayAmt', 'Ring', 0.9, 0.9999, 0.0001], ['attack', 'Attack', 0.001, 0.8, 0.001],
    ['release', 'Release', 0.01, 1.5, 0.01], ['gain', 'Gain', 0, 1.5, 0.01],
  ],
  modal: [
    ['modes', 'Modes', 1, 12, 1], ['inharmonicity', 'Inharmonic', 0, 0.12, 0.001],
    ['damping', 'Damping', 0.5, 9, 0.1], ['modeDecay', 'Mode decay', 0.1, 1.2, 0.01],
    ['tilt', 'Tilt', 0.3, 1, 0.01], ['mallet', 'Mallet', 0, 1, 0.01],
    ['attack', 'Attack', 0.001, 0.3, 0.001], ['release', 'Release', 0.01, 2, 0.01], ['gain', 'Gain', 0, 1.5, 0.01],
  ],
  fm: [
    ['ratio', 'Ratio', 0.5, 10, 0.01], ['index', 'Index', 0, 10, 0.01],
    ['indexDecay', 'Index decay', 0.02, 2, 0.01], ['feedback', 'Feedback', 0, 1, 0.01],
    ['attack', 'Attack', 0.001, 1, 0.001], ['decay', 'Decay', 0.01, 2, 0.01],
    ['sustain', 'Sustain', 0, 1, 0.01], ['release', 'Release', 0.01, 2, 0.01], ['gain', 'Gain', 0, 1.5, 0.01],
  ],
  additive: [
    ...[0, 1, 2, 3, 4, 5, 6, 7].map(i => ['bar' + i, 'Harmonic ' + (i + 1), 0, 1, 0.01]),
    ['percussion', 'Percussion', 0, 5, 0.01], ['rotate', 'Rotate', 0, 12, 0.1],
    ['attack', 'Attack', 0.001, 1, 0.001], ['release', 'Release', 0.01, 2, 0.01], ['gain', 'Gain', 0, 1.5, 0.01],
  ],
  subtractive: [
    ['cutoff', 'Cutoff', 100, 8000, 10], ['filterEnv', 'Filter env', 0, 4, 0.01],
    ['resonance', 'Resonance', 0.2, 5, 0.01], ['detune', 'Detune', 0, 0.05, 0.001],
    ['lfoRate', 'LFO rate', 0.1, 12, 0.1], ['lfoDepth', 'LFO depth', 0, 1, 0.01],
    ['attack', 'Attack', 0.001, 1, 0.001], ['decay', 'Decay', 0.01, 2, 0.01],
    ['sustain', 'Sustain', 0, 1, 0.01], ['release', 'Release', 0.01, 2, 0.01], ['gain', 'Gain', 0, 1.5, 0.01],
  ],
  drum: [
    ['pitch', 'Pitch (semitones)', -12, 12, 0.1], ['gain', 'Gain', 0, 1.5, 0.01],
  ],
};

const state = {
  song: Core.defaultSong(),
  activeTrackId: 'track-1',
  selectedNoteId: null,
  selectedClipId: null,
  clipSamples: new Map(), // clip id -> { sampleRate, channels, samples }
  undoStack: [],
  redoStack: [],
  dirty: false,
  zoom: 56,
  octave: 3,
  activeKeys: new Map(), // midi -> worklet voice id
  pressedKeyMap: new Map(), // keyboard key -> midi
  audio: {
    ctx: null, master: null, worklet: null, ready: false,
    playbackSource: null, playbackStartCtx: 0, playTimer: null, metronomeTimer: null, nextClickBeat: 0, nextClickTime: 0,
    clipSource: null,
    clipPreviewNodes: [],
    notePreviewSource: null,
    recording: { active: false, pending: false, chunks: [], countInTimer: null, previewTimer: null, pollTimer: null, inflight: null },
  },
  playing: false,
  playheadBeat: 0,
  drag: null,
  raf: 0,
  tmeReady: false,
  tmeFrames: 0,
  tmeRectCount: 0,
};

function activeTrack() {
  return state.song.tracks.find(t => t.id === state.activeTrackId) || state.song.tracks[0];
}
function trackColor(track) {
  const i = state.song.tracks.indexOf(track);
  return TRACK_COLORS[(i < 0 ? 0 : i) % TRACK_COLORS.length];
}
function setStatus(text) { $('statusText').textContent = text; }
function markDirty() {
  state.dirty = true;
  $('dirtyBadge').hidden = false;
  projectState.set('song', Core.serializeSong(state.song));
}
function saveStateLabel() {
  const project = projectState.project || (window.TmgSaveDialog && window.TmgSaveDialog.projectPath && window.TmgSaveDialog.projectPath());
  $('saveState').textContent = project ? 'Project draft on' : 'No project';
}
function pushUndo() {
  state.undoStack.push(JSON.stringify(Core.serializeSong(state.song)));
  if (state.undoStack.length > 60) state.undoStack.shift();
  state.redoStack.length = 0;
}
function restoreSnapshot(json) {
  const oldClips = state.song.clips;
  const song = Core.normalizeSong(JSON.parse(json));
  for (const c of song.clips) {
    for (const o of oldClips) if (o.id === c.id) { c.path = c.path || o.path; }
  }
  state.song = song;
  if (!state.song.tracks.some(t => t.id === state.activeTrackId)) state.activeTrackId = state.song.tracks[0].id;
  if (!state.song.clips.some(c => c.id === state.selectedClipId)) state.selectedClipId = state.song.clips[0]?.id || null;
  state.selectedNoteId = null;
  markDirty();
  renderAll();
}
function undo() {
  if (!state.undoStack.length) { setStatus('Nothing to undo'); return; }
  state.redoStack.push(JSON.stringify(Core.serializeSong(state.song)));
  restoreSnapshot(state.undoStack.pop());
  setStatus('Undo');
}
function redo() {
  if (!state.redoStack.length) { setStatus('Nothing to redo'); return; }
  state.undoStack.push(JSON.stringify(Core.serializeSong(state.song)));
  restoreSnapshot(state.redoStack.pop());
  setStatus('Redo');
}

// ------------------------------ Audio engine ------------------------------
async function ensureAudio() {
  if (state.audio.ctx) {
    if (state.audio.ctx.state === 'suspended') await state.audio.ctx.resume();
    return state.audio.ctx;
  }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx({ sampleRate: 48000, latencyHint: 'interactive' });
  state.audio.ctx = ctx;
  const master = ctx.createGain();
  master.gain.value = 0.9;
  master.connect(ctx.destination);
  state.audio.master = master;
  try {
    if (ctx.audioWorklet) {
      await ctx.audioWorklet.addModule('synth-engines.js');
      await ctx.audioWorklet.addModule('worklet-processor.js');
      const node = new AudioWorkletNode(ctx, 'tmg-synth-processor', {
        numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
      });
      node.connect(master);
      node.port.onmessage = (event) => {
        const msg = event.data || {};
        if (msg.type === 'level') {
          $('liveMeter').style.width = Math.min(100, Math.round(msg.value * 130)) + '%';
        }
      };
      state.audio.worklet = node;
      state.audio.ready = true;
      $('audioState').textContent = 'AudioWorklet ready (48 kHz)';
    }
  } catch (err) {
    console.warn('AudioWorklet unavailable:', err);
    $('audioState').textContent = 'AudioWorklet unavailable';
    setStatus('AudioWorklet could not start: ' + err.message);
  }
  if (ctx.state === 'suspended') await ctx.resume();
  return ctx;
}

function currentInstrumentParams() {
  const track = activeTrack();
  return Core.resolveInstrument(state.song, track);
}

async function liveNoteOn(midi, velocity = 0.8) {
  const ctx = await ensureAudio();
  if (state.activeKeys.has(midi)) return;
  const inst = currentInstrumentParams();
  const id = Math.floor(Math.random() * 1e9) + 1;
  state.activeKeys.set(midi, { id, start: ctx.currentTime });
  if (state.audio.worklet) {
    state.audio.worklet.port.postMessage({
      type: 'noteOn', id, engine: inst.engine,
      params: inst.params, freq: Engines.midiToFreq(midi), midi, velocity,
    });
  } else {
    // Fallback: short Web Audio oscillator preview if AudioWorklet is unavailable.
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = Engines.midiToFreq(midi);
    gain.gain.value = 0.12 * velocity;
    osc.connect(gain); gain.connect(state.audio.master);
    osc.start();
    state.activeKeys.set(midi, { id, osc, gain, start: ctx.currentTime });
  }
  setKeyVisual(midi, true);
}

function liveNoteOff(midi) {
  const entry = state.activeKeys.get(midi);
  if (!entry) return;
  state.activeKeys.delete(midi);
  if (state.audio.worklet && !entry.osc) {
    state.audio.worklet.port.postMessage({ type: 'noteOff', id: entry.id });
  } else if (entry.osc) {
    try { entry.osc.stop(); } catch {}
    try { entry.osc.disconnect(); entry.gain.disconnect(); } catch {}
  }
  setKeyVisual(midi, false);
}

function panicAll() {
  for (const midi of [...state.activeKeys.keys()]) liveNoteOff(midi);
  if (state.audio.worklet) state.audio.worklet.port.postMessage({ type: 'allOff' });
  stopClipPreview();
  stopNoteClipPreview();
  $('liveMeter').style.width = '0%';
}

function setKeyVisual(midi, on) {
  document.querySelectorAll('.pkey[data-midi="' + midi + '"]').forEach(el => el.classList.toggle('active', on));
}

// ------------------------------ Undo/notes --------------------------------
function addNote(midi, start, duration = 1, velocity = 0.8, track = activeTrack()) {
  pushUndo();
  const note = {
    id: 'note-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6),
    pitch: Math.max(0, Math.min(127, Math.round(midi))),
    start: Math.max(0, start), duration: Math.max(0.05, duration), velocity,
  };
  track.notes.push(note);
  state.selectedNoteId = note.id;
  markDirty();
  return note;
}

function deleteSelectedNote() {
  const track = activeTrack();
  const before = track.notes.length;
  track.notes = track.notes.filter(n => n.id !== state.selectedNoteId);
  if (track.notes.length !== before) {
    pushUndo();
    state.selectedNoteId = null;
    markDirty();
    renderAll();
    setStatus('Note deleted');
  }
}

function snapBeat(beat) {
  const snap = Number($('snapSelect').value) || 0.5;
  return Math.round(beat / snap) * snap;
}

// ------------------------------ Piano roll --------------------------------
function totalBeats() {
  let maxBeat = Math.max(state.song.loop.endBeat || 16, 16);
  for (const t of state.song.tracks) for (const n of t.notes) maxBeat = Math.max(maxBeat, n.start + n.duration);
  for (const c of state.song.clips) maxBeat = Math.max(maxBeat, c.startBeat + Math.ceil(c.durationSec * state.song.tempo / 60));
  return Math.ceil(maxBeat) + 2;
}

function midiLabel(midi) {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return names[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}
function isBlackKey(midi) { return [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12); }

function rollRange() {
  let low = LOW_MIDI;
  let high = HIGH_MIDI;
  for (const track of state.song.tracks) {
    for (const note of track.notes) {
      low = Math.min(low, note.pitch - 1);
      high = Math.max(high, note.pitch + 1);
    }
  }
  return { low: Math.max(0, low), high: Math.min(127, high) };
}

// The piano roll is painted by the TME engine (WebGPU, WebGL fallback), not
// by a 2D canvas. TME renders to the #game canvas in device pixels, so the
// logical roll coordinates are scaled by backing / logical size.
function rollLogicalSize() {
  const beats = totalBeats();
  const range = rollRange();
  const wrap = $('roll-wrap');
  const viewW = wrap && wrap.clientWidth ? wrap.clientWidth : 0;
  const viewH = wrap && wrap.clientHeight ? wrap.clientHeight : 0;
  return {
    width: Math.max(720, LABEL_W + beats * state.zoom, viewW),
    height: Math.max((range.high - range.low + 1) * ROW_H, viewH),
  };
}

function syncRollCanvasSize() {
  const canvas = $('game');
  const size = rollLogicalSize();
  if (!canvas) return size;
  const width = size.width + 'px';
  const height = size.height + 'px';
  if (canvas.style.width !== width || canvas.style.height !== height) {
    canvas.style.width = width;
    canvas.style.height = height;
    // TME re-reads canvas.clientWidth/Height on a window resize event.
    window.dispatchEvent(new Event('resize'));
  }
  return size;
}

function updateRollLabels() {
  $('trackSummary').textContent = `${state.song.tracks.length} tracks · ${state.song.tracks.reduce((s, t) => s + t.notes.length, 0)} notes · ${state.song.clips.length} clips`;
  $('timeDisplay').textContent = (state.playheadBeat * 60 / state.song.tempo).toFixed(2) + ' s';
}

function drawPianoRoll() {
  syncRollCanvasSize();
  updateRollScrollbars();
  updateRollLabels();
}

function updateRollScrollbars() {
  const wrap = $('roll-wrap');
  const sy = $('rollScrollY'), sx = $('rollScrollX');
  const ty = $('rollThumbY'), tx = $('rollThumbX'), corner = $('rollScrollCorner');
  if (!wrap || !sy || !sx || !ty || !tx) return;
  const viewW = wrap.clientWidth, viewH = wrap.clientHeight;
  const contentW = wrap.scrollWidth, contentH = wrap.scrollHeight;
  const scrollableX = contentW > viewW + 1 && viewW > 0;
  const scrollableY = contentH > viewH + 1 && viewH > 0;
  sy.classList.toggle('active', scrollableY);
  sx.classList.toggle('active', scrollableX);
  sy.style.bottom = scrollableX ? '11px' : '2px';
  sx.style.right = scrollableY ? '11px' : '2px';
  if (corner) corner.hidden = !(scrollableX && scrollableY);
  if (scrollableY) {
    const trackH = Math.max(1, sy.clientHeight);
    const thumbH = Math.min(trackH, Math.max(26, Math.round(trackH * (viewH / Math.max(1, contentH)))));
    const maxTop = Math.max(0, trackH - thumbH);
    const top = maxTop > 0 ? (wrap.scrollTop / Math.max(1, contentH - viewH)) * maxTop : 0;
    ty.style.height = thumbH + 'px';
    ty.style.transform = `translateY(${top}px)`;
  }
  if (scrollableX) {
    const trackW = Math.max(1, sx.clientWidth);
    const thumbW = Math.min(trackW, Math.max(26, Math.round(trackW * (viewW / Math.max(1, contentW)))));
    const maxLeft = Math.max(0, trackW - thumbW);
    const left = maxLeft > 0 ? (wrap.scrollLeft / Math.max(1, contentW - viewW)) * maxLeft : 0;
    tx.style.width = thumbW + 'px';
    tx.style.transform = `translateX(${left}px)`;
  }
}

let rollScrollbarDrag = null;
function onRollScrollbarMove(event) {
  if (!rollScrollbarDrag) return;
  if (event.pointerId !== undefined && rollScrollbarDrag.pointerId !== undefined && event.pointerId !== rollScrollbarDrag.pointerId) return;
  event.preventDefault();
  const { axis, startPos, startScroll, track, wrap } = rollScrollbarDrag;
  const thumb = axis === 'y' ? $('rollThumbY') : $('rollThumbX');
  if (!thumb) return;
  const trackRect = track.getBoundingClientRect();
  const thumbRect = thumb.getBoundingClientRect();
  const trackSize = axis === 'y' ? trackRect.height : trackRect.width;
  const thumbSize = axis === 'y' ? thumbRect.height : thumbRect.width;
  const maxTravel = Math.max(1, trackSize - thumbSize);
  const delta = axis === 'y' ? event.clientY - startPos : event.clientX - startPos;
  const scrollSpan = axis === 'y' ? wrap.scrollHeight - wrap.clientHeight : wrap.scrollWidth - wrap.clientWidth;
  const next = startScroll + (delta / maxTravel) * scrollSpan;
  if (axis === 'y') wrap.scrollTop = Math.max(0, Math.min(scrollSpan, next));
  else wrap.scrollLeft = Math.max(0, Math.min(scrollSpan, next));
  updateRollScrollbars();
}
function endRollScrollbarDrag(event) {
  if (!rollScrollbarDrag) return;
  const { track, pointerId } = rollScrollbarDrag;
  if (event && event.pointerId !== undefined && pointerId !== undefined && event.pointerId !== pointerId) return;
  track.classList.remove('dragging');
  try { if (pointerId !== undefined) track.releasePointerCapture?.(pointerId); } catch {}
  window.removeEventListener('pointermove', onRollScrollbarMove, true);
  window.removeEventListener('pointerup', endRollScrollbarDrag, true);
  window.removeEventListener('pointercancel', endRollScrollbarDrag, true);
  rollScrollbarDrag = null;
}
function beginRollScrollbarDrag(event, axis) {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (rollScrollbarDrag) return;
  const wrap = $('roll-wrap');
  const track = axis === 'y' ? $('rollScrollY') : $('rollScrollX');
  const thumb = axis === 'y' ? $('rollThumbY') : $('rollThumbX');
  if (!wrap || !track || !thumb) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.target !== thumb) {
    const trackRect = track.getBoundingClientRect();
    const thumbRect = thumb.getBoundingClientRect();
    const click = axis === 'y' ? event.clientY - trackRect.top : event.clientX - trackRect.left;
    const thumbSize = axis === 'y' ? thumbRect.height : thumbRect.width;
    const trackSize = axis === 'y' ? trackRect.height : trackRect.width;
    const maxTravel = Math.max(1, trackSize - thumbSize);
    const ratio = Math.max(0, Math.min(1, (click - thumbSize / 2) / maxTravel));
    if (axis === 'y') wrap.scrollTop = ratio * (wrap.scrollHeight - wrap.clientHeight);
    else wrap.scrollLeft = ratio * (wrap.scrollWidth - wrap.clientWidth);
    updateRollScrollbars();
  }
  rollScrollbarDrag = {
    axis, track, wrap,
    pointerId: event.pointerId,
    startPos: axis === 'y' ? event.clientY : event.clientX,
    startScroll: axis === 'y' ? wrap.scrollTop : wrap.scrollLeft,
  };
  track.classList.add('dragging');
  try { track.setPointerCapture?.(event.pointerId); } catch {}
  window.addEventListener('pointermove', onRollScrollbarMove, true);
  window.addEventListener('pointerup', endRollScrollbarDrag, true);
  window.addEventListener('pointercancel', endRollScrollbarDrag, true);
}

function paintPianoRollTme() {
  state.tmeFrames++;
  const canvas = $('game');
  if (!canvas || typeof window.rect !== 'function') return;
  const clipMap = new Map(state.song.clips.map(c => [c.id, c]));
  let waveformBars = 0;
  const size = rollLogicalSize();
  const W = size.width;
  const H = size.height;
  const sx = canvas.width > 0 ? canvas.width / W : 1;
  const sy = canvas.height > 0 ? canvas.height / H : 1;
  let rectCount = 0;
  const rect = (x, y, w, h, color, alpha) => {
    if (!(w > 0) || !(h > 0)) return;
    if (alpha === undefined) window.rect(x * sx, y * sy, w * sx, h * sy, color);
    else window.rect(x * sx, y * sy, w * sx, h * sy, color, 0, 1, alpha);
    rectCount++;
  };
  const labels = [];
  const text = (value, x, y, sizePx, color) => { labels.push([value, x, y, sizePx, color]); };
  const beats = totalBeats();
  const range = rollRange();
  rect(0, 0, W, H, '#1e1e1e');
  // Pitch rows: every pitch up to the full note range is drawn.
  for (let midi = range.low; midi <= range.high; midi++) {
    const y = (range.high - midi) * ROW_H;
    rect(LABEL_W, y, W - LABEL_W, ROW_H,
      isBlackKey(midi) ? '#1d1d20' : (((midi % 12) === 0) ? '#242428' : '#1a1a1d'));
    if (midi % 12 === 0) {
      rect(LABEL_W, y, W - LABEL_W, 1, '#33333a');
      text(midiLabel(midi), 4, y + ROW_H - 12, 11, '#c8c8c8');
    }
  }
  // Beat grid fills the whole canvas width even when the song has few notes.
  const gridBeats = Math.max(beats, Math.ceil((W - LABEL_W) / state.zoom));
  for (let b = 0; b <= gridBeats; b++) {
    const x = LABEL_W + b * state.zoom;
    rect(x, 0, 1, H, b % 4 === 0 ? '#3c3c46' : (Number.isInteger(b) ? '#2a2a31' : '#222228'));
    if (b % 4 === 0 && b < gridBeats) text(String(b + 1), x + 3, 1, 11, '#8a8a94');
  }
  // Loop region
  if (state.song.loop.enabled) {
    const x0 = LABEL_W + state.song.loop.startBeat * state.zoom;
    const x1 = LABEL_W + state.song.loop.endBeat * state.zoom;
    rect(x0, 0, x1 - x0, H, '#ff8c00', 0.06);
    rect(x0, 0, 1, H, '#ff8c00', 0.5);
    rect(x1 - 1, 0, 1, H, '#ff8c00', 0.5);
  }
  // Notes
  const curTrack = activeTrack();
  for (const track of state.song.tracks) {
    const color = trackColor(track);
    for (const n of track.notes) {
      if (n.pitch < range.low || n.pitch > range.high) continue;
      const x = LABEL_W + n.start * state.zoom;
      const y = (range.high - n.pitch) * ROW_H + 1;
      const w = Math.max(4, n.duration * state.zoom - 1);
      const h = ROW_H - 2;
      const active = track === curTrack;
      rect(x, y, w, h, color, active ? 1 : 0.68);
      if (n.clipId) {
        const clip = clipMap.get(n.clipId);
        const peaksInfo = clip ? getClipPeaks(clip.id) : null;
        if (clip && peaksInfo && w >= 16) {
          const eff = noteClipEffective(n, clip);
          if (eff.remaining > 0.001) {
            const step = 3;
            const bars = Math.max(1, Math.floor((w - 4) / step));
            const maxH = h - 4;
            for (let j = 0; j < bars; j++) {
              const t = ((j + 0.5) / bars) * eff.remaining;
              let amp = clipPeakAt(peaksInfo, eff.rawStartSec + t, eff.remaining / bars);
              if (eff.fadeIn > 0 && t < eff.fadeIn) amp *= t / eff.fadeIn;
              if (eff.fadeOut > 0 && t > eff.remaining - eff.fadeOut) amp *= Math.max(0, (eff.remaining - t) / eff.fadeOut);
              const bh = Math.max(1, Math.min(maxH, Math.round(amp * maxH)));
              rect(x + 2 + j * step, y + (h - bh) / 2, 1, bh, '#000000', active ? 0.34 : 0.24);
              waveformBars++;
            }
          }
        } else if (w > 52) {
          // Fallback indicator when raw audio is unavailable (e.g. file missing).
          const bx = x + w - 17;
          for (let k = 0; k < 3; k++) {
            const bh = Math.max(3, h - 6 - (k === 1 ? 0 : 3));
            rect(bx + k * 4, y + 3 + (k === 1 ? 0 : 1.5), 2, bh, '#ffffff', 0.85);
          }
        }
      }
      if (active && state.selectedNoteId === n.id) {
        rect(x, y, w, 2, '#ffffff');
        rect(x, y + h - 2, w, 2, '#ffffff');
        rect(x, y, 2, h, '#ffffff');
        rect(x + w - 2, y, 2, h, '#ffffff');
      }
      if (w > 24) {
        const noteFontSize = 10;
        // Center the visible glyphs (Kanit cap-height centre ~0.79em below the
        // text origin) vertically inside the note bar, anchored at the left.
        text(midiLabel(n.pitch), x + 4, y + h / 2 - noteFontSize * 0.79, noteFontSize, '#000000');
      }
    }
  }
  // Playhead
  const px = LABEL_W + state.playheadBeat * state.zoom;
  rect(px - 0.75, 0, 1.5, H, '#ffb03b');
  rect(px - 5, 0, 10, 3, '#ffb03b');
  rect(px - 3.5, 3, 7, 3, '#ffb03b');
  rect(px - 2, 6, 4, 3, '#ffb03b');
  // TME WebGPU uses one shared rect uniform buffer per frame, so all rects
  // must form one consecutive batch before text/image draws; interleaving
  // text between rects would make earlier batches read the last rect data.
  if (typeof window.text === 'function') {
    for (const [value, x, y, sizePx, color] of labels) {
      window.text(value, x * sx, y * sy, sizePx * Math.max(sx, sy), color);
    }
  }
  state.tmeRectCount = rectCount;
  state.tmeWaveformBars = waveformBars;
  updateRollLabels();
}

function canvasPoint(event) {
  const canvas = $('game');
  const size = rollLogicalSize();
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * (size.width / rect.width);
  const y = (event.clientY - rect.top) * (size.height / rect.height);
  return { x, y };
}
function hitNote(track, x, y) {
  const beat = (x - LABEL_W) / state.zoom;
  const range = rollRange();
  const midi = range.high - Math.floor(y / ROW_H);
  let best = null;
  for (const n of track.notes) {
    if (n.pitch !== midi) continue;
    // Half-open bounds keep touching notes unambiguous at their shared edge.
    if (beat >= n.start && beat < n.start + n.duration) {
      if (!best || n.start > best.start) best = n;
    }
  }
  return best;
}

function onRollDown(event) {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  const canvas = $('game');
  const { x, y } = canvasPoint(event);
  if (x < LABEL_W) return;
  const track = activeTrack();
  const note = hitNote(track, x, y);
  const beat = (x - LABEL_W) / state.zoom;
  event.preventDefault();
  try { canvas.setPointerCapture?.(event.pointerId); } catch {}
  canvas.focus?.({ preventScroll: true });
  if (note) {
    state.selectedNoteId = note.id;
    renderNoteClipEditor();
    const rightEdge = LABEL_W + (note.start + note.duration) * state.zoom;
    const mode = Math.abs(x - rightEdge) <= 6 ? 'resize' : 'move';
    pushUndo();
    state.drag = { mode, note, startBeat: note.start, duration: note.duration, offsetBeat: beat - note.start, startX: x, startY: y };
  } else {
    const range = rollRange();
    const midi = range.high - Math.floor(y / ROW_H);
    if (midi < range.low || midi > range.high) return;
    const start = Math.max(0, snapBeat(beat));
    const snap = Number($('snapSelect').value) || 0.5;
    const n = addNote(midi, start, Math.max(0.5, snap * 2));
    renderNoteClipEditor();
    state.drag = { mode: 'move', note: n, startBeat: n.start, duration: n.duration, offsetBeat: 0, startX: x, startY: y };
    setStatus('Inserted note at beat ' + start);
  }
  renderRollOnly();
}
function onRollMove(event) {
  if (!state.drag) return;
  const { x, y } = canvasPoint(event);
  const { note, mode, startBeat, duration, offsetBeat } = state.drag;
  const beat = (x - LABEL_W) / state.zoom;
  if (mode === 'resize') {
    note.duration = Math.max(0.125, snapBeat(Math.max(0.125, beat - note.start)));
  } else {
    note.start = Math.max(0, snapBeat(beat - offsetBeat));
    const range = rollRange();
    const midi = range.high - Math.floor(y / ROW_H);
    if (midi >= range.low && midi <= range.high && midi !== note.pitch) note.pitch = midi;
  }
  void startBeat; void duration;
  renderRollOnly();
}
function onRollUp(event) {
  if (!state.drag) return;
  state.drag = null;
  try {
    if (event && event.pointerId !== undefined) $('game').releasePointerCapture?.(event.pointerId);
  } catch {}
  markDirty();
  renderRollOnly();
  renderNoteClipEditor();
}

function deleteNoteAtPoint(x, y) {
  if (x < LABEL_W) return false;
  const beat = (x - LABEL_W) / state.zoom;
  const range = rollRange();
  const midi = range.high - Math.floor(y / ROW_H);
  const edge = 6 / state.zoom;
  let targetTrack = null;
  let note = null;
  // Prefer the selected note when the right-click lands on/near it, so two
  // touching notes are easy to delete individually.
  if (state.selectedNoteId) {
    for (const track of state.song.tracks) {
      const selected = track.notes.find(n => n.id === state.selectedNoteId);
      if (selected && selected.pitch === midi && beat >= selected.start - edge && beat <= selected.start + selected.duration + edge) {
        targetTrack = track;
        note = selected;
        break;
      }
    }
  }
  if (!note) {
    const active = activeTrack();
    targetTrack = active;
    note = hitNote(active, x, y);
    if (!note) {
      for (const track of state.song.tracks) {
        if (track === active) continue;
        const candidate = hitNote(track, x, y);
        if (candidate) { targetTrack = track; note = candidate; break; }
      }
    }
  }
  if (!note) return false;
  pushUndo();
  targetTrack.notes = targetTrack.notes.filter(n => n.id !== note.id);
  if (state.selectedNoteId === note.id) state.selectedNoteId = null;
  state.activeTrackId = targetTrack.id;
  markDirty();
  renderAll();
  setStatus(`Deleted ${midiLabel(note.pitch)} note on ${targetTrack.name}`);
  return true;
}

function renderRollOnly() {
  drawPianoRoll();
}

// ---------------------------- Track / mixer UI ----------------------------
function renderTrackTabs() {
  const box = $('trackTabs');
  box.replaceChildren();
  for (const track of state.song.tracks) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'track-tab' + (track.id === state.activeTrackId ? ' active' : '');
    tab.dataset.trackId = track.id;
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = trackColor(track);
    const label = document.createElement('span');
    label.textContent = track.name + ' · ' + (Core.findInstrument(track.presetId)?.name || track.presetId);
    tab.append(sw, label);
    tab.onclick = () => {
      state.activeTrackId = track.id;
      state.selectedNoteId = null;
      renderAll();
    };
    box.appendChild(tab);
  }
}

function renderMixer() {
  const box = $('mixer');
  box.replaceChildren();
  for (const track of state.song.tracks) {
    const strip = document.createElement('div');
    strip.className = 'mixer-strip' + (track.id === state.activeTrackId ? ' active' : '');
    strip.dataset.trackId = track.id;
    const title = document.createElement('div');
    title.className = 'strip-title';
    const color = document.createElement('span');
    color.className = 'swatch'; color.style.cssText = `width:9px;height:9px;border-radius:50%;background:${trackColor(track)}`;
    const name = document.createElement('input');
    name.type = 'text'; name.value = track.name; name.title = 'Track name';
    name.onchange = () => { pushUndo(); track.name = name.value.trim() || track.name; markDirty(); renderAll(); };
    title.append(color, name);
    strip.appendChild(title);
    const miniRows = [
      ['vol', 'Volume', track.volume, 0, 2, 0.01, true],
      ['pan', 'Pan', track.pan, -1, 1, 0.01, true],
      ['reverb', 'Reverb', track.reverb, 0, 1, 0.01, true],
      ['delay', 'Delay', track.delay, 0, 1, 0.01, true],
    ];
    for (const [key, label, value, min, max, step, isRange] of miniRows) {
      const row = document.createElement('div');
      row.className = 'mini';
      const l = document.createElement('span'); l.textContent = label;
      const input = document.createElement('input');
      input.type = isRange ? 'range' : 'number';
      input.min = min; input.max = max; input.step = step; input.value = value;
      input.dataset.mix = key; input.dataset.track = track.id;
      const numEl = document.createElement('span');
      numEl.className = 'mono'; numEl.textContent = Number(value).toFixed(2);
      input.oninput = () => {
        track[key] = Number(input.value);
        numEl.textContent = Number(track[key]).toFixed(2);
        markDirty();
      };
      input.onchange = () => { if (state.playing) restartPlayback(); };
      row.append(l, input, numEl);
      strip.appendChild(row);
    }
    const buttons = document.createElement('div');
    buttons.className = 'strip-buttons';
    const mute = document.createElement('button');
    mute.type = 'button'; mute.textContent = 'Mute'; mute.classList.toggle('on', track.mute);
    mute.onclick = () => { pushUndo(); track.mute = !track.mute; markDirty(); renderMixer(); if (state.playing) restartPlayback(); };
    const solo = document.createElement('button');
    solo.type = 'button'; solo.textContent = 'Solo'; solo.classList.toggle('on', track.solo);
    solo.onclick = () => { pushUndo(); track.solo = !track.solo; markDirty(); renderMixer(); if (state.playing) restartPlayback(); };
    buttons.append(mute, solo);
    strip.appendChild(buttons);
    strip.onclick = (e) => {
      if (e.target.closest('input') || e.target.closest('button')) return;
      state.activeTrackId = track.id;
      renderAll();
    };
    box.appendChild(strip);
  }
}

function renderSynthControls() {
  const track = activeTrack();
  const inst = currentInstrumentParams();
  const box = $('synthControls');
  box.replaceChildren();
  $('instrumentInfo').textContent = `${inst.name} — engine: ${inst.engine} · ${track.params && Object.keys(track.params).length ? 'edited' : 'preset'}`;
  const specs = PARAM_SPECS[inst.engine] || [];
  const effective = inst.params;
  for (const [key, label, min, max, step] of specs) {
    const row = document.createElement('div');
    row.className = 'control-row';
    const lab = document.createElement('label'); lab.textContent = label;
    let input;
    if (inst.engine === 'additive' && key.startsWith('bar')) {
      const idx = Number(key.slice(3));
      const bars = Array.isArray(track.params.harmonics) ? track.params.harmonics.slice() : (effective.harmonics || []).slice();
      const value = bars[idx] ?? 0;
      input = document.createElement('input');
      input.type = 'range'; input.min = 0; input.max = 1; input.step = 0.01; input.value = value;
      const num = document.createElement('input');
      num.type = 'number'; num.min = 0; num.max = 1; num.step = 0.01; num.value = Number(value).toFixed(2);
      const setVal = (v) => {
        while (bars.length < 8) bars.push(0);
        bars[idx] = Math.max(0, Math.min(1, Number(v)));
        track.params.harmonics = bars.slice(0, 8);
        input.value = bars[idx]; num.value = Number(bars[idx]).toFixed(2);
        markDirty();
      };
      input.oninput = () => setVal(input.value);
      num.oninput = () => setVal(num.value);
      row.append(lab, input, num);
      box.appendChild(row);
      continue;
    }
    if (inst.engine === 'subtractive' && key === 'cutoff') {
      // waveform selector added first below
    }
    input = document.createElement('input');
    input.type = 'range'; input.min = min; input.max = max; input.step = step; input.value = effective[key] ?? min;
    input.dataset.param = key;
    const num = document.createElement('input');
    num.type = 'number'; num.min = min; num.max = max; num.step = step; num.value = Number(effective[key] ?? min).toFixed(step < 0.01 ? 4 : 2);
    const setVal = (v) => {
      const value = Math.max(min, Math.min(max, Number(v)));
      track.params[key] = value;
      input.value = value; num.value = value.toFixed(step < 0.01 ? 4 : 2);
      markDirty();
    };
    input.oninput = () => setVal(input.value);
    num.oninput = () => setVal(num.value);
    row.append(lab, input, num);
    box.appendChild(row);
  }
  if (inst.engine === 'subtractive') {
    const row = document.createElement('div');
    row.className = 'control-row';
    const lab = document.createElement('label'); lab.textContent = 'Waveform';
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', 'Waveform');
    for (const w of ['saw', 'square', 'triangle', 'sine']) {
      const opt = document.createElement('option'); opt.value = w; opt.textContent = w;
      if ((track.params.waveform || effective.waveform) === w) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.onchange = () => { track.params.waveform = sel.value; markDirty(); };
    row.append(lab, enhanceSelect(sel));
    box.appendChild(row);
  }
}

function renderPresetSelect() {
  const sel = $('presetSelect');
  sel.replaceChildren();
  const gm = document.createElement('optgroup'); gm.label = 'Western instruments';
  for (const inst of Engines.GM_INSTRUMENTS) {
    const opt = document.createElement('option');
    opt.value = inst.id; opt.textContent = inst.name;
    gm.appendChild(opt);
  }
  sel.appendChild(gm);
  const cn = document.createElement('optgroup'); cn.label = 'Chinese instruments';
  for (const inst of Engines.CHINESE_INSTRUMENTS) {
    const opt = document.createElement('option'); opt.value = inst.id; opt.textContent = inst.name;
    cn.appendChild(opt);
  }
  sel.appendChild(cn);
  const custom = Object.entries(state.song.customPresets || {});
  if (custom.length) {
    const cg = document.createElement('optgroup'); cg.label = 'Custom presets';
    for (const [id, p] of custom) {
      const opt = document.createElement('option'); opt.value = id; opt.textContent = p.name;
      cg.appendChild(opt);
    }
    sel.appendChild(cg);
  }
  sel.value = activeTrack().presetId;
  if (sel.value !== activeTrack().presetId) {
    // Preset id was removed; fall back to GM piano.
    activeTrack().presetId = 'gm-1';
    sel.value = 'gm-1';
  }
}

// ------------------------------ Clip UI -----------------------------------
function escapeSvgText(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
}

function getClipPeaks(clipId) {
  const raw = state.clipSamples.get(clipId);
  if (!raw || !raw.samples || !raw.samples.length) return null;
  if (raw._wavePeaks) return raw._wavePeaks;
  const frames = Math.floor(raw.samples.length / raw.channels);
  if (frames <= 0) return null;
  const count = Math.min(512, Math.max(1, frames));
  const peaks = new Float32Array(count);
  const step = frames / count;
  let maxPeak = 1e-6;
  for (let b = 0; b < count; b++) {
    const start = Math.floor(b * step);
    const end = Math.max(start + 1, Math.min(frames, Math.floor((b + 1) * step)));
    let peak = 0;
    for (let i = start; i < end; i++) {
      for (let ch = 0; ch < raw.channels; ch++) {
        const v = Math.abs(raw.samples[i * raw.channels + ch] || 0);
        if (v > peak) peak = v;
      }
    }
    peaks[b] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }
  for (let b = 0; b < count; b++) peaks[b] = Math.min(1, peaks[b] / maxPeak);
  const info = { peaks, durationSec: frames / raw.sampleRate };
  raw._wavePeaks = info;
  return info;
}

function clipPeakAt(info, centerSec, windowSec) {
  if (!info || !info.peaks.length || !(info.durationSec > 0)) return 0;
  const n = info.peaks.length;
  const a = Math.max(0, Math.min(n - 1, Math.floor((centerSec - windowSec / 2) / info.durationSec * n)));
  const b = Math.max(a, Math.min(n - 1, Math.floor((centerSec + windowSec / 2) / info.durationSec * n)));
  let peak = 0;
  for (let i = a; i <= b; i++) if (info.peaks[i] > peak) peak = info.peaks[i];
  return peak;
}

function noteClipEffective(note, clip) {
  const raw = state.clipSamples.get(clip.id);
  const rawDuration = raw && raw.samples && raw.sampleRate
    ? Math.floor(raw.samples.length / raw.channels) / raw.sampleRate
    : (clip.offsetSec + clip.durationSec);
  const baseDur = Math.max(0, Math.min(clip.durationSec, rawDuration - clip.offsetSec));
  const trimStart = Math.max(0, Math.min(note.clipTrimStart || 0, baseDur));
  const trimEnd = Math.max(0, Math.min(note.clipTrimEnd || 0, Math.max(0, baseDur - trimStart)));
  const remaining = Math.max(0, baseDur - trimStart - trimEnd);
  const fadeIn = Math.max(0, Math.min(note.clipFadeIn || 0, remaining));
  const fadeOut = Math.max(0, Math.min(note.clipFadeOut || 0, remaining));
  const rawStartSec = clip.offsetSec + trimStart;
  return { rawDuration, baseDur, trimStart, trimEnd, remaining, fadeIn, fadeOut, rawStartSec, rawEndSec: rawStartSec + remaining };
}

function findNoteById(noteId) {
  if (!noteId) return null;
  for (const track of state.song.tracks) {
    const note = track.notes.find(n => n.id === noteId);
    if (note) return { track, note };
  }
  return null;
}

function selectedNoteWithClip() {
  const found = findNoteById(state.selectedNoteId);
  if (!found) return null;
  const clip = found.note.clipId ? state.song.clips.find(c => c.id === found.note.clipId) : null;
  return { ...found, clip };
}

function drawNoteClipWaveform(note, clip) {
  const svg = $('noteClipWaveform');
  if (!svg) return;
  const W = 320, H = 96;
  const parts = [`<rect x="0" y="0" width="${W}" height="${H}" fill="#111"/>`];
  const addText = (text, x, y, size, fill) => {
    parts.push(`<text x="${x}" y="${y}" font-family="JetBrains Mono, monospace" font-size="${size}" fill="${fill}">${escapeSvgText(text)}</text>`);
  };
  if (!note || !clip) {
    addText('No note clip', 8, H / 2 + 4, 11, '#666');
    svg.innerHTML = parts.join('');
    return;
  }
  const eff = noteClipEffective(note, clip);
  const raw = state.clipSamples.get(clip.id);
  if (!raw || !raw.samples.length) {
    addText('Raw clip file not loaded', 8, H / 2 + 4, 11, '#666');
    svg.innerHTML = parts.join('');
    return;
  }
  const frames = Math.floor(raw.samples.length / raw.channels);
  const startFrame = Math.max(0, Math.min(frames, Math.floor(eff.rawStartSec * raw.sampleRate)));
  const endFrame = Math.max(startFrame, Math.min(frames, Math.floor(eff.rawEndSec * raw.sampleRate)));
  const span = Math.max(1, endFrame - startFrame);
  const segments = [];
  for (let x = 0; x < W; x++) {
    const s0 = startFrame + Math.floor(x / W * span);
    const s1 = Math.max(s0 + 1, startFrame + Math.floor((x + 1) / W * span));
    let min = 1, max = -1;
    for (let i = s0; i < Math.min(frames, s1); i++) {
      let v = 0;
      for (let ch = 0; ch < raw.channels; ch++) v += raw.samples[i * raw.channels + ch] || 0;
      v /= raw.channels;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (min > max) { min = 0; max = 0; }
    const t = ((x + 0.5) / W) * eff.remaining;
    let env = 1;
    if (eff.fadeIn > 0 && t < eff.fadeIn) env *= t / eff.fadeIn;
    if (eff.fadeOut > 0 && t > eff.remaining - eff.fadeOut) env *= Math.max(0, (eff.remaining - t) / eff.fadeOut);
    const y0 = (1 - max * env) * (H - 22) / 2 + 11;
    const y1 = (1 - min * env) * (H - 22) / 2 + 11;
    segments.push(`M${(x + 0.5).toFixed(1)} ${y0.toFixed(2)}L${(x + 0.5).toFixed(1)} ${Math.max(y0 + 1, y1).toFixed(2)}`);
  }
  if (segments.length) parts.push(`<path d="${segments.join('')}" stroke="#7bd88f" stroke-width="1" fill="none"/>`);
  // Fade envelope guides.
  if (eff.fadeIn > 0 && eff.remaining > 0) {
    const fx = Math.min(W / 2, (eff.fadeIn / eff.remaining) * W);
    parts.push(`<path d="M0 ${(H - 11).toFixed(1)} L${fx.toFixed(1)} 11" stroke="#ff8c00" stroke-width="1" stroke-dasharray="3 2" fill="none" opacity="0.8"/>`);
  }
  if (eff.fadeOut > 0 && eff.remaining > 0) {
    const fx = Math.min(W / 2, (eff.fadeOut / eff.remaining) * W);
    parts.push(`<path d="M${(W - fx).toFixed(1)} 11 L${W} ${(H - 11).toFixed(1)}" stroke="#ff8c00" stroke-width="1" stroke-dasharray="3 2" fill="none" opacity="0.8"/>`);
  }
  parts.push(`<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="none" stroke="#ff8c00" stroke-width="1"/>`);
  addText(`${clip.name} · ${eff.remaining.toFixed(2)}s / ${eff.baseDur.toFixed(2)}s`, 6, 12, 10, '#d4d4d4');
  addText(`${eff.fadeIn.toFixed(2)}s`, 6, H - 5, 9, '#ffb03b');
  addText(`${eff.fadeOut.toFixed(2)}s`, W - 40, H - 5, 9, '#ffb03b');
  svg.innerHTML = parts.join('');
}

function renderNoteClipEditor() {
  const empty = $('noteClipEmpty');
  const editor = $('noteClipEditor');
  if (!empty || !editor) return;
  const found = selectedNoteWithClip();
  if (!found || !found.clip) {
    empty.hidden = false;
    editor.hidden = true;
    empty.textContent = found
      ? 'This note has no attached clip. Drag a clip chip from Clips onto a note to attach recorded or uploaded audio.'
      : 'Select a note with attached audio, or drag a clip chip from Clips onto a note in the piano roll.';
    return;
  }
  const { note, clip } = found;
  const eff = noteClipEffective(note, clip);
  const duration = Math.max(0.01, eff.baseDur);
  empty.hidden = true;
  editor.hidden = false;
  const ts = $('noteTrimStart'), te = $('noteTrimEnd'), fi = $('noteFadeIn'), fo = $('noteFadeOut');
  ts.max = Math.max(0, duration - 0.01).toFixed(2);
  te.max = Math.max(0, duration - 0.01).toFixed(2);
  fi.max = Math.max(0, eff.remaining).toFixed(2);
  fo.max = Math.max(0, eff.remaining).toFixed(2);
  ts.value = eff.trimStart; te.value = eff.trimEnd;
  fi.value = eff.fadeIn; fo.value = eff.fadeOut;
  $('noteTrimStartValue').textContent = eff.trimStart.toFixed(2) + 's';
  $('noteTrimEndValue').textContent = eff.trimEnd.toFixed(2) + 's';
  $('noteFadeInValue').textContent = eff.fadeIn.toFixed(2) + 's';
  $('noteFadeOutValue').textContent = eff.fadeOut.toFixed(2) + 's';
  $('noteClipLength').textContent = eff.remaining.toFixed(2) + ' s';
  $('noteClipInfo').textContent = `${clip.name} — note ${midiLabel(note.pitch)} · base ${duration.toFixed(2)}s · audible ${eff.remaining.toFixed(2)}s`;
  drawNoteClipWaveform(note, clip);
}

function updateNoteClipField(kind, rawValue) {
  const found = selectedNoteWithClip();
  if (!found || !found.clip) return;
  const { note, clip } = found;
  const eff = noteClipEffective(note, clip);
  const duration = Math.max(0.01, eff.baseDur);
  const value = Math.max(0, Number(rawValue) || 0);
  let trimStart = eff.trimStart, trimEnd = eff.trimEnd;
  let fadeIn = eff.fadeIn, fadeOut = eff.fadeOut;
  if (kind === 'trimStart') trimStart = Math.min(value, Math.max(0, duration - 0.01 - trimEnd));
  else if (kind === 'trimEnd') trimEnd = Math.min(value, Math.max(0, duration - 0.01 - trimStart));
  const remaining = Math.max(0, duration - trimStart - trimEnd);
  if (kind === 'fadeIn') fadeIn = Math.min(value, remaining);
  else if (kind === 'fadeOut') fadeOut = Math.min(value, remaining);
  fadeIn = Math.min(fadeIn, remaining);
  fadeOut = Math.min(fadeOut, remaining);
  note.clipTrimStart = trimStart;
  note.clipTrimEnd = trimEnd;
  note.clipFadeIn = fadeIn;
  note.clipFadeOut = fadeOut;
  markDirty();
  renderNoteClipEditor();
  drawPianoRoll();
}

function stopNoteClipPreview() {
  const src = state.audio.notePreviewSource;
  if (src) {
    state.audio.notePreviewSource = null;
    try { src.onended = null; src.stop(); src.disconnect(); } catch {}
  }
}

async function previewNoteClip() {
  const found = selectedNoteWithClip();
  if (!found || !found.clip) { setStatus('No note clip to preview'); return; }
  const { track, note, clip } = found;
  const ctx = await ensureAudio();
  stopNoteClipPreview();
  stopClipPreview();
  const temp = {
    format: 'tmsong', version: state.song.version || 1,
    name: state.song.name, tempo: state.song.tempo,
    timeSignature: state.song.timeSignature,
    loop: { enabled: false, startBeat: 0, endBeat: 4 },
    metronome: false, output: { mono: false }, customPresets: {},
    tracks: [{
      ...track, volume: 1, pan: 0, mute: false, solo: false, reverb: 0, delay: 0,
      notes: [{ ...note, start: 0 }],
    }],
    clips: [clip],
  };
  const rendered = Core.renderSong(temp, { preparedClips: prepareClips(), VoiceDenoiser });
  if (!rendered.samples.length) { setStatus('Note clip is empty'); return; }
  const buffer = ctx.createBuffer(2, rendered.frames, 48000);
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
  for (let i = 0; i < rendered.frames; i++) { L[i] = rendered.samples[i * 2]; R[i] = rendered.samples[i * 2 + 1]; }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(state.audio.master);
  state.audio.notePreviewSource = src;
  src.onended = () => {
    if (state.audio.notePreviewSource === src) {
      state.audio.notePreviewSource = null;
      try { src.disconnect(); } catch {}
    }
  };
  src.start();
  setStatus('Previewing note clip ' + clip.name);
}

function drawClipWaveform() {
  const svg = $('clipWaveform');
  if (!svg) return;
  const W = 320, H = 84;
  const parts = [`<rect x="0" y="0" width="${W}" height="${H}" fill="#111"/>`];
  const addText = (text, x, y, size, fill) => {
    parts.push(`<text x="${x}" y="${y}" font-family="JetBrains Mono, monospace" font-size="${size}" fill="${fill}">${escapeSvgText(text)}</text>`);
  };
  const clip = state.song.clips.find(c => c.id === state.selectedClipId);
  if (!clip) {
    addText('No clip selected', 8, H / 2 + 4, 11, '#666');
    svg.innerHTML = parts.join('');
    updateClipControls();
    return;
  }
  const raw = state.clipSamples.get(clip.id);
  updateClipControls();
  if (!raw || !raw.samples.length) {
    addText('Raw clip file not loaded (path: ' + (clip.path || 'in-memory only') + ')', 8, H / 2 + 4, 11, '#666');
    svg.innerHTML = parts.join('');
    return;
  }
  const frames = Math.floor(raw.samples.length / raw.channels);
  const step = Math.max(1, Math.floor(frames / W));
  const segments = [];
  for (let x = 0; x < W; x++) {
    const start = x * step;
    if (start >= frames) break;
    let min = 1, max = -1;
    const end = Math.min(frames, start + step);
    for (let i = start; i < end; i++) {
      let v = 0;
      for (let ch = 0; ch < raw.channels; ch++) v += raw.samples[i * raw.channels + ch];
      v /= raw.channels;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const y0 = (1 - max) * H / 2, y1 = (1 - min) * H / 2;
    segments.push(`M${(x + 0.5).toFixed(1)} ${y0.toFixed(2)}L${(x + 0.5).toFixed(1)} ${Math.max(y0 + 1, y1).toFixed(2)}`);
  }
  if (segments.length) parts.push(`<path d="${segments.join('')}" stroke="#7bd88f" stroke-width="1" fill="none"/>`);
  // Show clip offset/duration window
  const totalSec = frames / raw.sampleRate;
  if (totalSec > 0) {
    const x0 = Math.min(W, clip.offsetSec / totalSec * W);
    const x1 = Math.min(W, (clip.offsetSec + clip.durationSec) / totalSec * W);
    parts.push(`<rect x="0" y="0" width="${x0.toFixed(2)}" height="${H}" fill="#000" fill-opacity="0.45"/>`);
    parts.push(`<rect x="${x1.toFixed(2)}" y="0" width="${(W - x1).toFixed(2)}" height="${H}" fill="#000" fill-opacity="0.45"/>`);
    parts.push(`<rect x="${(x0 + 0.5).toFixed(2)}" y="0.5" width="${Math.max(1, x1 - x0 - 1).toFixed(2)}" height="${H - 1}" fill="none" stroke="#ff8c00" stroke-width="1"/>`);
  }
  addText(`${clip.name} · ${totalSec.toFixed(2)}s · ${raw.sampleRate}Hz/${raw.channels}ch${clip.denoise ? ' · denoise on' : ' · denoise off'}`, 6, 12, 10, '#d4d4d4');
  svg.innerHTML = parts.join('');
}

function renderClipSelect() {
  const sel = $('clipSelect');
  sel.replaceChildren();
  const optNone = document.createElement('option'); optNone.value = ''; optNone.textContent = '(none)';
  sel.appendChild(optNone);
  for (const clip of state.song.clips) {
    const opt = document.createElement('option'); opt.value = clip.id; opt.textContent = clip.name;
    sel.appendChild(opt);
  }
  if (!state.selectedClipId || !state.song.clips.some(c => c.id === state.selectedClipId)) {
    state.selectedClipId = state.song.clips[0]?.id || null;
  }
  sel.value = state.selectedClipId || '';
  renderClipLibrary();
  drawClipWaveform();
}

function selectClipById(clipId) {
  state.selectedClipId = clipId;
  const sel = $('clipSelect');
  if (sel) sel.value = clipId || '';
  renderClipLibrary();
  drawClipWaveform();
}

function renderClipLibrary() {
  const box = $('clipLibrary');
  if (!box) return;
  box.replaceChildren();
  for (const clip of state.song.clips) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'clip-chip' + (clip.id === state.selectedClipId ? ' selected' : '');
    chip.dataset.clipId = clip.id;
    chip.textContent = clip.name;
    chip.title = 'Drag onto a note to attach, or click to select';
    chip.addEventListener('click', () => selectClipById(clip.id));
    chip.addEventListener('pointerdown', (e) => startClipDrag(e, clip.id));
    box.appendChild(chip);
  }
}

let clipDrag = null;
function moveClipGhost(x, y) {
  if (!clipDrag) return;
  clipDrag.ghost.style.left = (x + 12) + 'px';
  clipDrag.ghost.style.top = (y + 12) + 'px';
}
function onClipDragMove(e) {
  if (!clipDrag) return;
  e.preventDefault();
  moveClipGhost(e.clientX, e.clientY);
}
function onClipDragUp(e) {
  if (!clipDrag) return;
  e.preventDefault();
  const { clipId, startX, startY } = clipDrag;
  const moved = Math.hypot(e.clientX - startX, e.clientY - startY) >= 4;
  cleanupClipDrag();
  if (moved) dropClipAtPoint(clipId, e.clientX, e.clientY);
  else selectClipById(clipId);
}
function cleanupClipDrag() {
  if (!clipDrag) return;
  clipDrag.ghost.remove();
  if (clipDrag.chip) clipDrag.chip.classList.remove('dragging');
  clipDrag = null;
  window.removeEventListener('pointermove', onClipDragMove, true);
  window.removeEventListener('pointerup', onClipDragUp, true);
  window.removeEventListener('pointercancel', cleanupClipDrag, true);
}
function startClipDrag(event, clipId) {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (clipDrag) return;
  const clip = state.song.clips.find(c => c.id === clipId);
  if (!clip) return;
  event.preventDefault();
  const ghost = document.createElement('div');
  ghost.className = 'clip-drag-ghost';
  ghost.textContent = clip.name;
  document.body.appendChild(ghost);
  const chip = event.currentTarget;
  if (chip && chip.classList) chip.classList.add('dragging');
  clipDrag = { clipId, ghost, chip, startX: event.clientX, startY: event.clientY };
  moveClipGhost(event.clientX, event.clientY);
  window.addEventListener('pointermove', onClipDragMove, true);
  window.addEventListener('pointerup', onClipDragUp, true);
  window.addEventListener('pointercancel', cleanupClipDrag, true);
  setStatus(`Drag "${clip.name}" onto a note or empty grid cell`);
}

function attachClipToNote(noteId, clipId, trackId) {
  const clip = state.song.clips.find(c => c.id === clipId);
  if (!clip) return false;
  const tracks = trackId ? state.song.tracks.filter(t => t.id === trackId) : state.song.tracks;
  for (const track of tracks) {
    const note = track.notes.find(n => n.id === noteId);
    if (!note) continue;
    pushUndo();
    note.clipId = clip.id;
    const defaultFade = Math.min(0.05, Math.max(0, clip.durationSec / 4));
    note.clipTrimStart = 0;
    note.clipTrimEnd = 0;
    note.clipFadeIn = defaultFade;
    note.clipFadeOut = defaultFade;
    state.selectedNoteId = note.id;
    state.activeTrackId = track.id;
    markDirty();
    renderAll();
    showInspectorTab('noteClip');
    setStatus(`Attached "${clip.name}" to ${midiLabel(note.pitch)} note — adjust trim and fades in Note Clip`);
    return true;
  }
  return false;
}

function dropClipAtPoint(clipId, clientX, clientY) {
  const clip = state.song.clips.find(c => c.id === clipId);
  const canvas = $('game');
  if (!clip || !canvas) return false;
  const rect = canvas.getBoundingClientRect();
  if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
    setStatus('Drop the clip on the piano roll');
    return false;
  }
  const size = rollLogicalSize();
  const x = (clientX - rect.left) * (size.width / rect.width);
  const y = (clientY - rect.top) * (size.height / rect.height);
  if (x < LABEL_W) return false;
  const active = activeTrack();
  let targetTrack = active;
  let note = hitNote(active, x, y);
  if (!note) {
    for (const track of state.song.tracks) {
      if (track === active) continue;
      const candidate = hitNote(track, x, y);
      if (candidate) { targetTrack = track; note = candidate; break; }
    }
  }
  if (note) return attachClipToNote(note.id, clip.id, targetTrack.id);
  const range = rollRange();
  const midi = range.high - Math.floor(y / ROW_H);
  if (midi < range.low || midi > range.high) return false;
  const beat = (x - LABEL_W) / state.zoom;
  const snap = Number($('snapSelect').value) || 0.5;
  const start = Math.max(0, snapBeat(beat));
  const clipBeats = Math.max(0.5, Math.round((clip.durationSec * state.song.tempo / 60) * 4) / 4);
  pushUndo();
  const created = {
    id: 'note-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6),
    pitch: midi,
    start,
    duration: Math.max(snap * 2, clipBeats),
    velocity: 0.85,
    clipId: clip.id,
    clipTrimStart: 0,
    clipTrimEnd: 0,
    clipFadeIn: Math.min(0.05, Math.max(0, clip.durationSec / 4)),
    clipFadeOut: Math.min(0.05, Math.max(0, clip.durationSec / 4)),
  };
  targetTrack.notes.push(created);
  state.selectedNoteId = created.id;
  state.activeTrackId = targetTrack.id;
  markDirty();
  renderAll();
  showInspectorTab('noteClip');
  setStatus(`Added "${clip.name}" as note ${midiLabel(midi)} at beat ${start}`);
  return true;
}

function syncClipRangeValues() {
  const gain = $('clipGain');
  const pan = $('clipPan');
  if (gain && $('clipGainValue')) $('clipGainValue').textContent = Number(gain.value).toFixed(2);
  if (pan && $('clipPanValue')) $('clipPanValue').textContent = Number(pan.value).toFixed(2);
}

function updateClipControls() {
  const clip = state.song.clips.find(c => c.id === state.selectedClipId);
  const disabled = !clip;
  for (const id of ['clipStartBeat', 'clipOffset', 'clipDuration', 'clipGain', 'clipFadeIn', 'clipFadeOut', 'clipPan', 'clipDenoise']) {
    $(id).disabled = disabled;
  }
  if (!clip) {
    $('clipDenoise').checked = false;
    syncClipRangeValues();
    syncDenoiseWarning();
    return;
  }
  if (document.activeElement !== $('clipStartBeat')) $('clipStartBeat').value = clip.startBeat;
  if (document.activeElement !== $('clipOffset')) $('clipOffset').value = clip.offsetSec;
  if (document.activeElement !== $('clipDuration')) $('clipDuration').value = clip.durationSec;
  if (document.activeElement !== $('clipGain')) $('clipGain').value = clip.gain;
  if (document.activeElement !== $('clipFadeIn')) $('clipFadeIn').value = clip.fadeIn;
  if (document.activeElement !== $('clipFadeOut')) $('clipFadeOut').value = clip.fadeOut;
  if (document.activeElement !== $('clipPan')) $('clipPan').value = clip.pan;
  $('clipDenoise').checked = !!clip.denoise;
  syncClipRangeValues();
  syncDenoiseWarning();
}

function applyClipControls() {
  const clip = state.song.clips.find(c => c.id === state.selectedClipId);
  if (!clip) return;
  pushUndo();
  clip.startBeat = Math.max(0, Number($('clipStartBeat').value) || 0);
  clip.offsetSec = Math.max(0, Number($('clipOffset').value) || 0);
  clip.durationSec = Math.max(0.01, Number($('clipDuration').value) || 0.01);
  clip.gain = Math.max(0, Math.min(4, Number($('clipGain').value) || 0));
  clip.fadeIn = Math.max(0, Number($('clipFadeIn').value) || 0);
  clip.fadeOut = Math.max(0, Number($('clipFadeOut').value) || 0);
  clip.pan = Math.max(-1, Math.min(1, Number($('clipPan').value) || 0));
  clip.denoise = $('clipDenoise').checked;
  markDirty();
  renderClipSelect();
  if (state.playing) restartPlayback();
  setStatus('Clip settings applied');
}

function uploadRawClip(clip, wavBytes, mime) {
  const project = projectState.project || (window.TmgSaveDialog && window.TmgSaveDialog.projectPath && window.TmgSaveDialog.projectPath());
  if (!project) return Promise.resolve(false);
  const path = clip.path || ('sound/clips/' + clip.id + '.wav');
  let binary = '';
  const bytes = wavBytes instanceof Uint8Array ? wavBytes : new Uint8Array(wavBytes);
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  const data = btoa(binary);
  void mime;
  return fetch('/api/files/upload', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, path, data, isBinary: true }),
  }).then(r => r.json()).then(r => {
    if (r.error) throw new Error(r.error);
    clip.path = path;
    return true;
  });
}

function createClipFromRaw(name, rawBufferOrSamples, opts = {}) {
  let sampleRate, channels, samples, rawWavBytes = opts.rawWavBytes || null;
  if (rawBufferOrSamples instanceof Float32Array) {
    sampleRate = opts.sampleRate || 48000;
    channels = opts.channels || 1;
    samples = rawBufferOrSamples;
    rawWavBytes = Core.encodeWav16(samples, { sampleRate, channels });
  } else {
    const decoded = Core.decodeWav(rawBufferOrSamples);
    sampleRate = decoded.sampleRate;
    channels = decoded.channels;
    samples = decoded.samples;
    if (!rawWavBytes) rawWavBytes = new Uint8Array(rawBufferOrSamples.buffer ? rawBufferOrSamples : rawBufferOrSamples);
  }
  const frames = Math.floor(samples.length / channels);
  const durationSec = Math.max(0.01, frames / sampleRate);
  const id = opts.id || ('clip-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1000));
  const clip = {
    id, name: name || 'Clip',
    startBeat: opts.startBeat || 0,
    offsetSec: 0,
    durationSec,
    gain: 1, fadeIn: 0, fadeOut: 0, pan: 0,
    denoise: false,
    sampleRate, channels,
  };
  state.clipSamples.set(id, { sampleRate, channels, samples });
  pushUndo();
  state.song.clips.push(clip);
  state.selectedClipId = id;
  markDirty();
  renderClipSelect();
  drawPianoRoll();
  uploadRawClip(clip, rawWavBytes).then(() => { markDirty(); }).catch(err => setStatus('Clip raw save warning: ' + err.message));
  return clip;
}

function selectedClip() { return state.song.clips.find(c => c.id === state.selectedClipId) || null; }

function rawClipWav(clip) {
  const raw = state.clipSamples.get(clip.id);
  if (!raw) return null;
  return Core.encodeWav16(raw.samples, { sampleRate: raw.sampleRate, channels: raw.channels });
}

function trimRawClip() {
  const clip = selectedClip();
  const raw = clip && state.clipSamples.get(clip.id);
  if (!clip || !raw) return;
  const start = Math.floor(Number($('clipOffset').value) * raw.sampleRate) * raw.channels;
  const end = Math.floor((Number($('clipOffset').value) + Number($('clipDuration').value)) * raw.sampleRate) * raw.channels;
  const trimmed = Core.trimClip(raw.samples, raw.channels, raw.sampleRate, Number($('clipOffset').value), Number($('clipOffset').value) + Number($('clipDuration').value));
  if (!trimmed.length) { setStatus('Nothing to trim'); return; }
  pushUndo();
  raw.samples = trimmed;
  raw._wavePeaks = null;
  clip.offsetSec = 0;
  clip.durationSec = Math.max(0.01, trimmed.length / raw.channels / raw.sampleRate);
  uploadRawClip(clip, rawClipWav(clip)).catch(err => setStatus('Raw save warning: ' + err.message));
  markDirty();
  renderClipSelect();
  setStatus('Clip raw trimmed');
  void start; void end;
}
function normalizeRawClip() {
  const clip = selectedClip();
  const raw = clip && state.clipSamples.get(clip.id);
  if (!clip || !raw) return;
  pushUndo();
  raw.samples = Core.normalizeClip(raw.samples, 0.95);
  raw._wavePeaks = null;
  uploadRawClip(clip, rawClipWav(clip)).catch(err => setStatus('Raw save warning: ' + err.message));
  markDirty();
  renderClipSelect();
  setStatus('Clip normalized');
}
function reverseRawClip() {
  const clip = selectedClip();
  const raw = clip && state.clipSamples.get(clip.id);
  if (!clip || !raw) return;
  pushUndo();
  raw.samples = Core.reverseClip(raw.samples, raw.channels);
  raw._wavePeaks = null;
  uploadRawClip(clip, rawClipWav(clip)).catch(err => setStatus('Raw save warning: ' + err.message));
  markDirty();
  renderClipSelect();
  setStatus('Clip reversed');
}
function deleteSelectedClip() {
  const clip = selectedClip();
  if (!clip) return;
  pushUndo();
  state.song.clips = state.song.clips.filter(c => c.id !== clip.id);
  state.clipSamples.delete(clip.id);
  for (const track of state.song.tracks) {
    for (const note of track.notes) {
      if (note.clipId !== clip.id) continue;
      delete note.clipId;
      delete note.clipTrimStart;
      delete note.clipTrimEnd;
      delete note.clipFadeIn;
      delete note.clipFadeOut;
    }
  }
  state.selectedClipId = state.song.clips[0]?.id || null;
  markDirty();
  renderClipSelect();
  renderNoteClipEditor();
  drawPianoRoll();
  setStatus('Clip deleted');
}

function prepareClips() {
  const map = new Map();
  for (const clip of state.song.clips) {
    const raw = state.clipSamples.get(clip.id);
    if (raw) map.set(clip.id, raw.samples);
  }
  return map;
}

function processedClipSamples(clip) {
  const raw = state.clipSamples.get(clip.id);
  if (!raw) return null;
  let samples = raw.samples;
  let rate = raw.sampleRate;
  let channels = raw.channels;
  if (rate !== 48000) {
    samples = Core.resampleLinear(samples, rate, channels, 48000, channels);
    rate = 48000;
  }
  const off = Math.floor(clip.offsetSec * rate) * channels;
  const dur = Math.floor(clip.durationSec * rate) * channels;
  samples = samples.slice(off, off + dur);
  if (clip.denoise) samples = Core.denoiseClip(samples, channels, 48000, VoiceDenoiser);
  samples = Core.fadeClip(samples, channels, 48000, clip.fadeIn, clip.fadeOut);
  samples = Core.gainClip(samples, clip.gain);
  return { samples, channels, sampleRate: 48000 };
}

async function previewClip() {
  const clip = selectedClip();
  const processed = clip && processedClipSamples(clip);
  if (!processed) { setStatus('No clip to preview'); return; }
  const ctx = await ensureAudio();
  stopClipPreview();
  stopNoteClipPreview();
  const frames = Math.floor(processed.samples.length / processed.channels);
  const buffer = ctx.createBuffer(2, frames, 48000);
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
  for (let i = 0; i < frames; i++) {
    const l = processed.samples[i * processed.channels] || 0;
    const r = processed.samples[i * processed.channels + (processed.channels > 1 ? 1 : 0)] || 0;
    L[i] = l; R[i] = r;
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const gain = ctx.createGain();
  const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (pan) { pan.pan.value = clip.pan; src.connect(pan); pan.connect(gain); } else src.connect(gain);
  gain.gain.value = 0.9;
  gain.connect(state.audio.master);
  state.audio.clipSource = src;
  state.audio.clipPreviewNodes = pan ? [src, pan, gain] : [src, gain];
  const cleanupNodes = () => {
    for (const node of state.audio.clipPreviewNodes) { try { node.disconnect(); } catch {} }
    state.audio.clipPreviewNodes = [];
  };
  src.onended = () => {
    if (state.audio.clipSource === src) {
      state.audio.clipSource = null;
      cleanupNodes();
    }
  };
  src.start();
  setStatus('Previewing ' + clip.name + (clip.denoise ? ' (denoised, latency compensated)' : ''));
}
function stopClipPreview() {
  const src = state.audio.clipSource;
  if (src) {
    state.audio.clipSource = null;
    try { src.onended = null; src.stop(); } catch {}
  }
  for (const node of state.audio.clipPreviewNodes || []) { try { node.disconnect(); } catch {} }
  state.audio.clipPreviewNodes = [];
}

async function exportClipWav(clip = selectedClip()) {
  if (!clip) { setStatus('No clip selected'); return; }
  const processed = processedClipSamples(clip);
  if (!processed) { setStatus('Clip raw audio is not loaded'); return; }
  let samples = processed.samples;
  let channels = processed.channels;
  if (state.song.output.mono && channels > 1) { samples = Core.mixToMono(samples, channels); channels = 1; }
  const wav = Core.encodeWav16(samples, { sampleRate: 48000, channels });
  const blob = new Blob([wav], { type: 'audio/wav' });
  const filename = sanitizeFilename(clip.name) + '.wav';
  await saveBlobToProject('Export Clip WAV', filename, blob, 'assets');
  setStatus('Exported clip ' + filename);
}

// ------------------------- Recording / import WAV -------------------------
async function apiJson(path, options = {}) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || ('Request failed (' + response.status + ')'));
  return data;
}

function pcmBase64ToFloat32(base64) {
  if (!base64) return new Float32Array(0);
  const binary = atob(base64);
  const count = Math.floor(binary.length / 2);
  if (!count) return new Float32Array(0);
  const bytes = new Uint8Array(count * 2);
  for (let i = 0; i < binary.length && i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
  return samples;
}

async function refreshMicSources() {
  const select = $('micSourceSelect');
  if (!select) return;
  try {
    const data = await apiJson('/api/sound/audio/sources');
    const previous = select.value;
    select.replaceChildren();
    if (!data.sources || !data.sources.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'No microphone inputs found';
      select.appendChild(option);
      return;
    }
    for (const source of data.sources) {
      const option = document.createElement('option');
      option.value = source.name;
      option.textContent = source.description || source.name;
      select.appendChild(option);
    }
    if (previous && data.sources.some(s => s.name === previous)) select.value = previous;
    else if (data.defaultSource && data.sources.some(s => s.name === data.defaultSource)) select.value = data.defaultSource;
  } catch (err) {
    select.replaceChildren();
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Microphone unavailable (PipeWire/PulseAudio required)';
    select.appendChild(option);
    console.warn('Could not list microphone inputs:', err.message);
  }
}

function recordingTick() {
  const rec = state.audio.recording;
  if (!rec.active || rec.inflight) return;
  rec.inflight = apiJson('/api/sound/audio/record/poll')
    .then((data) => {
      if (!rec.active) return;
      if (data.pcm) {
        const samples = pcmBase64ToFloat32(data.pcm);
        if (samples.length) rec.chunks.push(samples);
      }
      $('recordMeter').style.width = Math.min(100, Math.round((data.level || 0) * 140)) + '%';
      if (data.error) $('recordState').textContent = data.error;
    })
    .catch(() => {})
    .finally(() => { rec.inflight = null; });
}

async function beginNativeCapture() {
  const rec = state.audio.recording;
  const select = $('micSourceSelect');
  const device = select ? select.value : '';
  await apiJson('/api/sound/audio/record/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device }),
  });
  rec.active = true;
  $('recordState').textContent = 'Recording… press Stop to finish (native 48 kHz mono capture)';
  rec.pollTimer = setInterval(recordingTick, 80);
  recordingTick();
}

async function startRecording() {
  const rec = state.audio.recording;
  if (rec.active || rec.pending) return;
  const beats = Math.max(0, Math.min(8, Number($('countInBeats').value) || 0));
  rec.chunks = [];
  rec.pollTimer = null;
  rec.inflight = null;
  $('recordBtn').disabled = true;
  $('stopRecordBtn').disabled = false;
  $('recordMeter').style.width = '0%';
  const failure = (err) => {
    rec.pending = false;
    rec.active = false;
    clearInterval(rec.pollTimer);
    rec.pollTimer = null;
    $('recordBtn').disabled = false;
    $('stopRecordBtn').disabled = true;
    $('recordState').textContent = 'Microphone error: ' + err.message;
    setStatus('Recording failed: ' + err.message);
  };
  if (beats > 0) {
    rec.pending = true;
    const beatSec = 60 / state.song.tempo;
    let remaining = beats;
    $('recordState').textContent = `Count-in… ${remaining} beat${remaining === 1 ? '' : 's'}`;
    const click = () => {
      if (!rec.pending) return;
      if (remaining <= 0) {
        rec.pending = false;
        beginNativeCapture().catch(failure);
        return;
      }
      playClick(remaining % state.song.timeSignature[0] === 1);
      remaining--;
      $('recordState').textContent = `Count-in… ${remaining} beat${remaining === 1 ? '' : 's'}`;
      rec.previewTimer = setTimeout(click, beatSec * 1000);
    };
    click();
  } else {
    try { await beginNativeCapture(); } catch (err) { failure(err); }
  }
}

async function stopRecording() {
  const rec = state.audio.recording;
  if (rec.pending) {
    clearTimeout(rec.previewTimer);
    rec.pending = false;
    $('recordBtn').disabled = false;
    $('stopRecordBtn').disabled = true;
    $('recordState').textContent = 'Count-in cancelled';
    return;
  }
  if (!rec.active) return;
  rec.active = false;
  clearInterval(rec.pollTimer);
  rec.pollTimer = null;
  if (rec.inflight) await rec.inflight.catch(() => {});
  $('recordBtn').disabled = false;
  $('stopRecordBtn').disabled = true;
  $('recordMeter').style.width = '0%';
  try {
    const finalData = await apiJson('/api/sound/audio/record/stop', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    if (finalData.pcm) {
      const samples = pcmBase64ToFloat32(finalData.pcm);
      if (samples.length) rec.chunks.push(samples);
    }
  } catch (err) {
    console.warn('Microphone stop failed', err);
  }
  const total = rec.chunks.reduce((s, c) => s + c.length, 0);
  const samples = new Float32Array(total);
  let off = 0;
  for (const c of rec.chunks) { samples.set(c, off); off += c.length; }
  rec.chunks = [];
  if (!total) {
    $('recordState').textContent = 'No audio captured';
    return;
  }
  const startBeat = state.playheadBeat || 0;
  const clip = createClipFromRaw('Recording ' + (state.song.clips.length + 1), samples, { sampleRate: 48000, channels: 1, startBeat: Math.round(startBeat * 4) / 4 });
  $('recordState').textContent = `Recorded ${(total / 48000).toFixed(2)}s raw (kept; denoise is applied only on playback/export)`;
  setStatus('Recorded clip ' + clip.name);
}

async function importWavArrayBuffer(arrayBuffer, name) {
  try {
    const bytes = new Uint8Array(arrayBuffer);
    const decoded = Core.decodeWav(bytes);
    const clip = createClipFromRaw(name || 'Imported.wav', bytes.slice());
    setStatus(`Imported ${clip.name}: ${decoded.sampleRate} Hz, ${decoded.channels} ch, ${(decoded.frames / decoded.sampleRate).toFixed(2)} s (resampled to 48 kHz on playback/export)`);
    return clip;
  } catch (err) {
    setStatus('WAV import failed: ' + err.message);
    return null;
  }
}

// ------------------------------- Transport --------------------------------
function playClick(accent) {
  const ctx = state.audio.ctx;
  if (!ctx || !state.audio.master) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = accent ? 1600 : 1100;
  gain.gain.setValueAtTime(accent ? 0.12 : 0.07, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.04);
  osc.connect(gain); gain.connect(state.audio.master);
  osc.start(); osc.stop(ctx.currentTime + 0.045);
}

async function playSong() {
  const ctx = await ensureAudio();
  stopPlayback(false);
  stopClipPreview();
  stopNoteClipPreview();
  const preparedClips = prepareClips();
  const rendered = Core.renderSong(state.song, { preparedClips, VoiceDenoiser });
  if (!rendered.samples.length) { setStatus('Nothing to play'); return; }
  const frames = rendered.frames;
  const buffer = ctx.createBuffer(2, frames, 48000);
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
  for (let i = 0; i < frames; i++) { L[i] = rendered.samples[i * 2]; R[i] = rendered.samples[i * 2 + 1]; }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(state.audio.master);
  const beatSec = 60 / state.song.tempo;
  const loop = state.song.loop;
  let loopStart = 0, loopEnd = 0;
  if (loop.enabled && loop.endBeat > loop.startBeat) {
    loopStart = loop.startBeat * beatSec;
    loopEnd = Math.min(frames / 48000, loop.endBeat * beatSec);
    if (loopEnd <= loopStart) loopEnd = Math.min(frames / 48000, loopStart + 0.5);
    src.loop = true;
    src.loopStart = loopStart;
    src.loopEnd = loopEnd;
  }
  state.audio.playbackSource = src;
  state.audio.playbackStartCtx = ctx.currentTime;
  state.playing = true;
  state.playheadBeat = 0;
  src.onended = () => {
    if (state.audio.playbackSource === src) stopPlayback(true);
  };
  src.start();
  state.playheadBeat = loop.enabled ? loop.startBeat : 0;
  // Metronome look-ahead timer (not part of export).
  if (state.song.metronome) {
    const startBeat = loop.enabled ? loop.startBeat : 0;
    state.audio.nextClickBeat = Math.floor(startBeat);
    state.audio.nextClickTime = ctx.currentTime;
    state.audio.metronomeTimer = setInterval(scheduleMetronome, 25);
  }
  $('playBtn').textContent = '▶ Playing';
  setStatus('Playing song (rendered with the same engine as export)');
  updatePlayhead();
  function scheduleMetronome() {
    if (!state.playing || !state.audio.ctx) return;
    const c = state.audio.ctx;
    const now = c.currentTime;
    while (state.audio.nextClickTime < now + 0.12) {
      const beat = state.audio.nextClickBeat;
      if (state.audio.nextClickTime >= now - 0.01) {
        const osc = c.createOscillator(), gain = c.createGain();
        osc.frequency.value = beat % state.song.timeSignature[0] === 0 ? 1600 : 1100;
        gain.gain.setValueAtTime(osc.frequency.value > 1400 ? 0.11 : 0.06, Math.max(now, state.audio.nextClickTime));
        gain.gain.exponentialRampToValueAtTime(0.0001, Math.max(now, state.audio.nextClickTime) + 0.04);
        osc.connect(gain); gain.connect(state.audio.master);
        osc.start(Math.max(now, state.audio.nextClickTime)); osc.stop(Math.max(now, state.audio.nextClickTime) + 0.045);
      }
      state.audio.nextClickBeat = beat + 1;
      if (loop.enabled && state.audio.nextClickBeat >= loop.endBeat) state.audio.nextClickBeat = loop.startBeat;
      state.audio.nextClickTime += beatSec;
    }
  }
}

function stopPlayback(ended) {
  if (state.audio.playbackSource) {
    const src = state.audio.playbackSource;
    state.audio.playbackSource = null;
    try { src.onended = null; src.stop(); } catch {}
    try { src.disconnect(); } catch {}
  }
  if (state.audio.metronomeTimer) { clearInterval(state.audio.metronomeTimer); state.audio.metronomeTimer = null; }
  state.playing = false;
  $('playBtn').textContent = '▶ Play';
  if (ended) { state.playheadBeat = state.song.loop.enabled ? state.song.loop.startBeat : 0; }
  else state.playheadBeat = 0;
  drawPianoRoll();
}
function restartPlayback() {
  if (state.playing) playSong().catch(err => setStatus('Playback error: ' + err.message));
}

function updatePlayhead() {
  if (!state.playing || !state.audio.ctx) return;
  const ctx = state.audio.ctx;
  const beatSec = 60 / state.song.tempo;
  const elapsed = ctx.currentTime - state.audio.playbackStartCtx;
  const loop = state.song.loop;
  let sec = elapsed;
  if (loop.enabled && state.audio.playbackSource) {
    const ls = loop.startBeat * beatSec;
    const le = Math.min(state.audio.playbackSource.buffer.duration, loop.endBeat * beatSec);
    if (le > ls && elapsed >= ls) {
      const rel = (elapsed - ls) % (le - ls);
      sec = ls + rel;
    }
  }
  state.playheadBeat = Math.max(0, sec / beatSec);
  drawPianoRoll();
  state.raf = requestAnimationFrame(updatePlayhead);
}

// ------------------------------ Save / open -------------------------------
function sanitizeFilename(name) {
  const s = String(name || 'song').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'song';
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function saveBlobToProject(title, filename, blob, folder) {
  const project = projectState.project || (window.TmgSaveDialog && window.TmgSaveDialog.projectPath && window.TmgSaveDialog.projectPath());
  if (project && window.TmgSaveDialog) {
    window.TmgSaveDialog.open({ title, filename, blob, folder });
    return true;
  }
  downloadBlob(filename, blob);
  setStatus('No project open — downloaded ' + filename);
  return false;
}

async function exportSongWav() {
  try {
    const rendered = Core.exportSongWav(state.song, { preparedClips: prepareClips(), VoiceDenoiser });
    const filename = sanitizeFilename(state.song.name) + '.wav';
    const blob = new Blob([rendered.wav], { type: 'audio/wav' });
    await saveBlobToProject('Export Song WAV', filename, blob, 'assets');
    setStatus(`Exported ${filename}: ${rendered.frames} frames, ${rendered.durationSec.toFixed(2)} s, peak ${rendered.peak.toFixed(3)}`);
  } catch (err) {
    setStatus('Export failed: ' + err.message);
  }
}

async function saveSong() {
  const data = Core.serializeSong(state.song);
  const text = JSON.stringify(data, null, 2);
  for (const clip of state.song.clips) {
    const raw = state.clipSamples.get(clip.id);
    if (raw && !clip.path) {
      try { await uploadRawClip(clip, rawClipWav(clip)); } catch {}
    }
  }
  const project = projectState.project || (window.TmgSaveDialog && window.TmgSaveDialog.projectPath && window.TmgSaveDialog.projectPath());
  if (project && window.TmgSaveDialog) {
    window.TmgSaveDialog.open({ title: 'Save Song project', filename: sanitizeFilename(state.song.name) + '.tmsong', text, folder: 'sound' });
  } else {
    downloadBlob(sanitizeFilename(state.song.name) + '.tmsong', new Blob([text], { type: 'application/json' }));
    setStatus('No project open — downloaded song .tmsong');
  }
  projectState.set('song', data);
  state.dirty = false;
  $('dirtyBadge').hidden = true;
  setStatus('Saved song draft / .tmsong');
}

async function openSongFile() {
  if (!window.TmgOpenDialog) return;
  const file = await window.TmgOpenDialog.open({ title: 'Open Song (.tmsong)', extensions: ['.tmsong'], folder: 'sound' });
  if (!file) return;
  try {
    await loadSongText(await file.text(), file.name.replace(/\.tmsong$/i, ''));
  } catch (err) { setStatus('Open failed: ' + err.message); }
}

async function loadSongText(text, name) {
  const data = JSON.parse(text);
  if (!data || data.format !== 'tmsong') throw new Error('Not a .tmsong file');
  pushUndo();
  const song = Core.normalizeSong(data);
  if (name) song.name = name;
  state.song = song;
  state.clipSamples.clear();
  state.activeTrackId = song.tracks[0]?.id || 'track-1';
  state.selectedClipId = song.clips[0]?.id || null;
  state.selectedNoteId = null;
  stopPlayback(false);
  markDirty();
  await loadClipRawFiles();
  renderAll();
  setStatus('Opened song ' + song.name);
}

async function loadClipRawFiles() {
  const project = projectState.project || (window.TmgSaveDialog && window.TmgSaveDialog.projectPath && window.TmgSaveDialog.projectPath());
  state.clipSamples.clear();
  if (!project) return;
  for (const clip of state.song.clips) {
    if (!clip.path) continue;
    try {
      const response = await fetch('/api/files/raw?project=' + encodeURIComponent(project) + '&path=' + encodeURIComponent(clip.path));
      if (!response.ok) continue;
      const decoded = Core.decodeWav(new Uint8Array(await response.arrayBuffer()));
      state.clipSamples.set(clip.id, { sampleRate: decoded.sampleRate, channels: decoded.channels, samples: decoded.samples });
      clip.sampleRate = decoded.sampleRate;
      clip.channels = decoded.channels;
    } catch (err) { console.warn('clip raw load failed', clip.path, err); }
  }
}

async function newSong() {
  if (state.playing) stopPlayback(false);
  await stopRecording();
  panicAll();
  state.song = Core.defaultSong();
  state.clipSamples.clear();
  state.activeTrackId = state.song.tracks[0].id;
  state.selectedClipId = null;
  state.selectedNoteId = null;
  state.undoStack.length = 0;
  state.redoStack.length = 0;
  markDirty();
  renderAll();
  setStatus('New song');
}

// ------------------------------- Keyboard UI ------------------------------
function renderPianoKeys() {
  const box = $('pianoKeys');
  const avail = box.clientWidth || 640;
  box.replaceChildren();
  // Keep each white key at its previous width (~43px) while the keyboard
  // itself spans the full bottom bar; wider windows show more octaves.
  const octaves = Math.max(2, Math.min(6, Math.round((avail / 43 - 1) / 7)));
  const semitones = octaves * 12 + 1;
  const maxBaseOctave = Math.max(0, Math.floor((127 - semitones) / 12) - 1);
  state.keyboardMaxOctave = maxBaseOctave;
  if (state.octave > maxBaseOctave) state.octave = maxBaseOctave;
  const baseMidi = 12 * (state.octave + 1);
  const whites = [];
  for (let s = 0; s < semitones; s++) if (!isBlackKey(baseMidi + s)) whites.push(s);
  const whiteW = 100 / whites.length;
  const whiteIndex = new Map(whites.map((s, i) => [s, i]));
  lastKeyWidth = box.clientWidth;
  const addKey = (s, black) => {
    const midi = baseMidi + s;
    const el = document.createElement('div');
    el.className = 'pkey' + (black ? ' black' : '');
    el.dataset.midi = String(midi);
    el.style.width = (black ? whiteW * 0.62 : whiteW) + '%';
    if (black) {
      let prevWhiteCount = 0;
      for (const ws of whites) if (ws < s) prevWhiteCount++;
      el.style.left = `calc(${prevWhiteCount * whiteW}% - ${whiteW * 0.31}%)`;
    } else {
      el.style.left = (whiteIndex.get(s) * whiteW) + '%';
    }
    if (!black && midi % 12 === 0) el.textContent = midiLabel(midi);
    if (!black) el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture?.(e.pointerId); liveNoteOn(midi, 0.85); });
    else el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture?.(e.pointerId); liveNoteOn(midi, 0.85); });
    const off = (e) => { e.preventDefault(); liveNoteOff(midi); };
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointerleave', (e) => { if (e.buttons) liveNoteOff(midi); });
    box.appendChild(el);
  };
  for (const s of whites) addKey(s, false);
  for (let s = 0; s < semitones; s++) if (isBlackKey(baseMidi + s)) addKey(s, true);
}

// --------------------------- Custom controls ------------------------------
// Native selects stay in the DOM (hidden) as the source of truth so existing
// reading/writing of .value and "change" listeners keeps working, while the
// visible control is the studio-styled square trigger + fixed popup list.
function enhanceSelect(select) {
  if (select._cselect) return select._cselect.wrap;
  const wrap = document.createElement('span');
  wrap.className = 'cselect';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cselect-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  if (select.id) btn.dataset.selectId = select.id;
  const ariaLabel = select.getAttribute('aria-label');
  if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
  const text = document.createElement('span');
  text.className = 'cselect-text';
  btn.appendChild(text);
  if (select.parentNode) select.parentNode.insertBefore(wrap, select);
  wrap.appendChild(btn);
  wrap.appendChild(select);
  select.style.display = 'none';
  select.setAttribute('tabindex', '-1');
  select.setAttribute('aria-hidden', 'true');

  const nativeValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  function syncLabel() {
    const opt = select.options[select.selectedIndex];
    text.textContent = opt ? opt.textContent : (select.dataset.placeholder || '—');
    btn.disabled = !!select.disabled;
  }
  Object.defineProperty(select, 'value', {
    configurable: true,
    get() { return nativeValue.get.call(select); },
    set(v) { nativeValue.set.call(select, v); syncLabel(); },
  });
  select.addEventListener('change', syncLabel);
  new MutationObserver(syncLabel).observe(select, {
    childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled'],
  });
  syncLabel();

  let list = null;
  let items = [];
  let focusIndex = -1;
  const ui = { wrap, btn, list: null };
  select._cselect = ui;

  function buildList() {
    list = document.createElement('div');
    list.className = 'cselect-list';
    list.setAttribute('role', 'listbox');
    if (ariaLabel) list.setAttribute('aria-label', ariaLabel);
    items = [];
    const addOption = (opt) => {
      const el = document.createElement('div');
      el.className = 'cselect-opt' + (opt.selected ? ' selected' : '') + (opt.disabled ? ' disabled' : '');
      el.setAttribute('role', 'option');
      if (opt.selected) el.setAttribute('aria-selected', 'true');
      if (opt.disabled) el.setAttribute('aria-disabled', 'true');
      el.textContent = opt.textContent;
      el.addEventListener('pointerdown', (e) => e.preventDefault());
      el.addEventListener('click', () => {
        if (opt.disabled) return;
        choose(opt);
        close();
        btn.focus();
      });
      items.push({ opt, el });
      list.appendChild(el);
    };
    for (const child of Array.from(select.children)) {
      if (child.tagName === 'OPTGROUP') {
        const head = document.createElement('div');
        head.className = 'cselect-group';
        head.textContent = child.label;
        list.appendChild(head);
        for (const opt of Array.from(child.children)) if (opt.tagName === 'OPTION') addOption(opt);
      } else if (child.tagName === 'OPTION') {
        addOption(child);
      }
    }
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'cselect-group';
      empty.textContent = 'No options';
      list.appendChild(empty);
    }
  }
  function choose(opt) {
    const idx = Array.prototype.indexOf.call(select.options, opt);
    if (idx < 0 || opt.disabled) return;
    const changed = select.selectedIndex !== idx;
    select.selectedIndex = idx;
    syncLabel();
    if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function scrollItemIntoList(item) {
    if (!list || !item) return;
    const lr = list.getBoundingClientRect();
    const er = item.el.getBoundingClientRect();
    if (er.top < lr.top) list.scrollTop -= lr.top - er.top;
    else if (er.bottom > lr.bottom) list.scrollTop += er.bottom - lr.bottom;
  }
  function paintFocus() {
    if (!list) return;
    items.forEach((item, i) => item.el.classList.toggle('focus', i === focusIndex));
    scrollItemIntoList(items[focusIndex]);
  }
  function moveFocus(delta) {
    if (!items.length) return;
    let i = focusIndex;
    for (let step = 0; step < items.length; step++) {
      i = (i + delta + items.length) % items.length;
      if (!items[i].opt.disabled) { focusIndex = i; paintFocus(); return; }
    }
  }
  function position() {
    if (!list) return;
    const r = btn.getBoundingClientRect();
    const margin = 6;
    const below = window.innerHeight - r.bottom - margin;
    const above = r.top - margin;
    const space = Math.max(80, below >= above ? below : above);
    list.style.maxHeight = Math.min(280, space) + 'px';
    list.style.minWidth = r.width + 'px';
    const lw = list.offsetWidth;
    const lh = list.offsetHeight;
    list.style.left = Math.max(4, Math.min(r.left, window.innerWidth - lw - 4)) + 'px';
    const placeBelow = below >= lh || below >= above;
    list.style.top = Math.max(4, placeBelow ? r.bottom + 1 : r.top - lh - 1) + 'px';
  }
  function onOutside(e) {
    if (list && !list.contains(e.target) && !btn.contains(e.target)) close();
  }
  function onScroll(e) {
    if (!list) return;
    // scrollIntoView() for the focused option can emit a document-level scroll;
    // only an unrelated scrollable ancestor should dismiss the dropdown.
    if (e.target === document || e.target === window || e.target === document.documentElement || e.target === document.body) return;
    // The piano roll can emit delayed scroll events (auto-centering/playhead),
    // which must not dismiss a dropdown opened after the scroll happened.
    if (e.target && e.target.id === 'roll-wrap') return;
    if (e.target instanceof Node && list.contains(e.target)) return;
    close();
  }
  function close() {
    if (!list) return;
    list.remove();
    list = null;
    ui.list = null;
    items = [];
    btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', onScroll, true);
  }
  function open(focusOption) {
    if (list || select.disabled) return;
    buildList();
    document.body.appendChild(list);
    ui.list = list;
    position();
    focusIndex = items.findIndex(item => item.opt === select.options[select.selectedIndex]);
    if (focusIndex < 0) focusIndex = items.findIndex(item => !item.opt.disabled);
    if (focusOption) paintFocus();
    else scrollItemIntoList(items[focusIndex]);
    btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
  }

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (list) close(); else open(false);
  });
  btn.addEventListener('focus', () => {
    if (typeof select.onfocus === 'function') select.onfocus({ target: select });
  });
  btn.addEventListener('keydown', (e) => {
    if (select.disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!list) { open(true); return; }
      moveFocus(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (list) {
        const item = items[focusIndex];
        if (item && !item.opt.disabled) choose(item.opt);
        close();
      } else {
        open(true);
      }
    } else if (e.key === 'Escape' && list) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      close();
    }
  });
  return wrap;
}

function showInspectorTab(tab) {
  document.querySelectorAll('.inspector-tab').forEach(btn => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  const instrument = $('paneInstrument');
  const clips = $('paneClips');
  const noteClip = $('paneNoteClip');
  if (instrument) instrument.hidden = tab !== 'instrument';
  if (clips) clips.hidden = tab !== 'clips';
  if (noteClip) noteClip.hidden = tab !== 'noteClip';
  if (tab === 'noteClip') renderNoteClipEditor();
}

function syncDenoiseWarning() {
  const on = !!($('denoiseToggle') && $('denoiseToggle').checked) || !!($('clipDenoise') && $('clipDenoise').checked);
  const warning = $('denoiseWarning');
  if (warning) warning.hidden = !on;
}

// ------------------------------- Rendering --------------------------------
function renderAll() {
  $('songNameLabel').textContent = state.song.name;
  $('tempoInput').value = state.song.tempo;
  $('loopToggle').checked = state.song.loop.enabled;
  $('loopStart').value = state.song.loop.startBeat;
  $('loopEnd').value = state.song.loop.endBeat;
  $('metronomeToggle').checked = state.song.metronome;
  renderTrackTabs();
  renderPresetSelect();
  renderSynthControls();
  renderMixer();
  renderClipSelect();
  renderNoteClipEditor();
  renderPianoKeys();
  drawPianoRoll();
  saveStateLabel();
}

// ------------------------------- Events -----------------------------------
function pushUndoMaybe() { pushUndo(); }

$('presetSelect').onchange = (e) => {
  const track = activeTrack();
  pushUndo();
  track.presetId = e.target.value;
  track.params = {};
  markDirty();
  renderSynthControls();
  renderTrackTabs();
  renderMixer();
  setStatus('Instrument: ' + currentInstrumentParams().name);
};
$('savePresetBtn').onclick = () => {
  const track = activeTrack();
  const inst = currentInstrumentParams();
  const rawName = ($('customPresetName').value || '').trim() || ('Preset ' + (Object.keys(state.song.customPresets).length + 1));
  pushUndo();
  const slug = rawName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'preset';
  let id = 'custom:' + slug;
  let n = 1;
  while (state.song.customPresets[id] && state.song.customPresets[id].name !== rawName) id = 'custom:' + slug + '-' + (++n);
  const baseId = track.presetId.startsWith('custom:') && state.song.customPresets[track.presetId] ? state.song.customPresets[track.presetId].baseId : track.presetId;
  state.song.customPresets[id] = { name: rawName, baseId, engine: inst.engine, params: JSON.parse(JSON.stringify(inst.params)) };
  track.presetId = id;
  track.params = {};
  markDirty();
  renderPresetSelect();
  renderSynthControls();
  renderTrackTabs();
  setStatus('Saved custom preset "' + rawName + '"');
};
$('auditionBtn').onclick = async () => {
  await liveNoteOn(60, 0.85);
  setTimeout(() => liveNoteOff(60), 500);
};
$('panicBtn').onclick = panicAll;

function duplicateActiveTrack() {
  const src = activeTrack();
  pushUndo();
  const id = 'track-' + Date.now().toString(36);
  const copy = JSON.parse(JSON.stringify(src));
  copy.id = id; copy.name = src.name + ' Copy';
  copy.notes = copy.notes.map((n, i) => ({ ...n, id: id + '-n' + i }));
  state.song.tracks.push(copy);
  state.activeTrackId = id;
  markDirty();
  renderAll();
}

$('addTrackBtn').onclick = () => {
  pushUndo();
  const id = 'track-' + Date.now().toString(36);
  const n = state.song.tracks.length + 1;
  state.song.tracks.push({ id, name: 'Track ' + n, presetId: 'gm-1', params: {}, volume: 0.8, pan: 0, mute: false, solo: false, reverb: 0.15, delay: 0.05, notes: [] });
  state.activeTrackId = id;
  markDirty();
  renderAll();
};
$('removeTrackBtn').onclick = () => {
  if (state.song.tracks.length <= 1) { setStatus('At least one track is required'); return; }
  pushUndo();
  state.song.tracks = state.song.tracks.filter(t => t.id !== state.activeTrackId);
  state.activeTrackId = state.song.tracks[0].id;
  markDirty();
  renderAll();
};

function onMenuAction(act) {
  switch (act) {
    case 'new-song': newSong(); break;
    case 'open-song': openSongFile(); break;
    case 'save-song': saveSong(); break;
    case 'import-wav': showInspectorTab('clips'); $('clipFileInput').click(); break;
    case 'export-song': exportSongWav(); break;
    case 'export-clip': exportClipWav(); break;
    case 'export-project': exportSongWav(); break;
    case 'undo': undo(); break;
    case 'redo': redo(); break;
    case 'delete-note': deleteSelectedNote(); break;
    case 'clear-track': pushUndo(); activeTrack().notes = []; markDirty(); renderAll(); break;
    case 'duplicate-track': duplicateActiveTrack(); break;
  }
}
bindMenus();
document.querySelectorAll('.menu-item').forEach(btn => {
  btn.addEventListener('click', () => {
    const act = btn.dataset.act;
    if (act) onMenuAction(act);
  });
});
document.querySelectorAll('.inspector-tab').forEach(btn => {
  btn.addEventListener('click', () => showInspectorTab(btn.dataset.tab));
});

$('playBtn').onclick = () => playSong().catch(err => setStatus('Playback failed: ' + err.message));
$('stopBtn').onclick = () => { stopPlayback(false); stopClipPreview(); stopNoteClipPreview(); panicAll(); };
$('tempoInput').onchange = () => { pushUndo(); state.song.tempo = Math.max(20, Math.min(300, Number($('tempoInput').value) || 120)); markDirty(); renderAll(); };
$('loopToggle').onchange = () => { state.song.loop.enabled = $('loopToggle').checked; markDirty(); drawPianoRoll(); };
$('loopStart').onchange = () => { state.song.loop.startBeat = Math.max(0, Number($('loopStart').value) || 0); if (state.song.loop.endBeat <= state.song.loop.startBeat) state.song.loop.endBeat = state.song.loop.startBeat + 1; markDirty(); renderAll(); };
$('loopEnd').onchange = () => { state.song.loop.endBeat = Math.max(state.song.loop.startBeat + 1, Number($('loopEnd').value) || 16); markDirty(); renderAll(); };
$('metronomeToggle').onchange = () => { state.song.metronome = $('metronomeToggle').checked; markDirty(); };

$('game').addEventListener('pointerdown', onRollDown);
$('game').addEventListener('pointermove', onRollMove);
$('game').addEventListener('pointerup', onRollUp);
$('game').addEventListener('pointercancel', onRollUp);
$('game').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const point = canvasPoint(e);
  deleteNoteAtPoint(point.x, point.y);
});
$('game').addEventListener('wheel', (e) => {
  const wrap = $('roll-wrap');
  if (!wrap) return;
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    wrap.scrollLeft += e.deltaX || e.deltaY;
  } else {
    wrap.scrollTop += e.deltaY;
  }
}, { passive: false });
window.addEventListener('pointerup', (e) => { if (state.drag) onRollUp(e); });
window.addEventListener('pointercancel', (e) => { if (state.drag) onRollUp(e); });

const mixerSection = $('mixer-section');
function setMixerCollapsed(collapsed) {
  mixerSection.classList.toggle('collapsed', collapsed);
  $('mixerToggle').setAttribute('aria-expanded', collapsed ? 'false' : 'true');
}
$('mixerToggle').onclick = () => setMixerCollapsed(!mixerSection.classList.contains('collapsed'));
if (window.matchMedia('(max-height: 620px)').matches) setMixerCollapsed(true);

$('importWavBtn').onclick = () => $('clipFileInput').click();
$('clipFileInput').onchange = async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  await importWavArrayBuffer(await file.arrayBuffer(), file.name);
  renderAll();
};
$('recordBtn').onclick = startRecording;
$('stopRecordBtn').onclick = stopRecording;
$('refreshMicBtn').onclick = () => refreshMicSources();
$('micSourceSelect').onfocus = () => { if (!$('micSourceSelect').options.length) void refreshMicSources(); };
$('denoiseToggle').onchange = () => {
  const on = $('denoiseToggle').checked;
  pushUndo();
  for (const c of state.song.clips) c.denoise = on;
  markDirty();
  renderClipSelect();
  syncDenoiseWarning();
  if (state.playing) restartPlayback();
  setStatus('Noise reduction ' + (on ? 'enabled on all clips (raw kept)' : 'disabled on all clips'));
};
$('clipSelect').onchange = () => { selectClipById($('clipSelect').value || null); };
$('clipApplyBtn').onclick = applyClipControls;
$('clipTrimBtn').onclick = trimRawClip;
$('clipNormalizeBtn').onclick = normalizeRawClip;
$('clipReverseBtn').onclick = reverseRawClip;
$('clipPlayBtn').onclick = previewClip;
$('clipDeleteBtn').onclick = deleteSelectedClip;
$('exportClipBtn').onclick = () => exportClipWav();
$('clipDenoise').onchange = () => {
  const clip = selectedClip();
  if (!clip) { syncDenoiseWarning(); return; }
  clip.denoise = $('clipDenoise').checked;
  markDirty();
  drawClipWaveform();
  syncDenoiseWarning();
  if (state.playing) restartPlayback();
};
for (const id of ['clipStartBeat', 'clipOffset', 'clipDuration', 'clipGain', 'clipFadeIn', 'clipFadeOut', 'clipPan']) {
  $(id).onchange = () => {
    const clip = selectedClip();
    if (!clip) return;
    clip.startBeat = Math.max(0, Number($('clipStartBeat').value) || 0);
    clip.offsetSec = Math.max(0, Number($('clipOffset').value) || 0);
    clip.durationSec = Math.max(0.01, Number($('clipDuration').value) || 0.01);
    clip.gain = Math.max(0, Math.min(4, Number($('clipGain').value) || 0));
    clip.fadeIn = Math.max(0, Number($('clipFadeIn').value) || 0);
    clip.fadeOut = Math.max(0, Number($('clipFadeOut').value) || 0);
    clip.pan = Math.max(-1, Math.min(1, Number($('clipPan').value) || 0));
    markDirty();
    drawClipWaveform();
    syncClipRangeValues();
  };
  $(id).oninput = () => {
    const clip = selectedClip();
    if (!clip) return;
    if (id === 'clipGain') clip.gain = Number($(id).value);
    if (id === 'clipPan') clip.pan = Number($(id).value);
    if (id === 'clipOffset') clip.offsetSec = Math.max(0, Number($(id).value) || 0);
    if (id === 'clipDuration') clip.durationSec = Math.max(0.01, Number($(id).value) || 0.01);
    if (id === 'clipStartBeat') clip.startBeat = Math.max(0, Number($(id).value) || 0);
    if (id === 'clipFadeIn') clip.fadeIn = Math.max(0, Number($(id).value) || 0);
    if (id === 'clipFadeOut') clip.fadeOut = Math.max(0, Number($(id).value) || 0);
    syncClipRangeValues();
  };
}

for (const [id, kind] of [
  ['noteTrimStart', 'trimStart'], ['noteTrimEnd', 'trimEnd'],
  ['noteFadeIn', 'fadeIn'], ['noteFadeOut', 'fadeOut'],
]) {
  const el = $(id);
  if (el) el.addEventListener('input', () => updateNoteClipField(kind, el.value));
}
$('noteClipPreviewBtn').onclick = () => previewNoteClip().catch(err => setStatus('Preview failed: ' + err.message));
$('noteClipDetachBtn').onclick = () => {
  const found = findNoteById(state.selectedNoteId);
  if (!found || !found.note.clipId) return;
  pushUndo();
  const clip = state.song.clips.find(c => c.id === found.note.clipId);
  delete found.note.clipId;
  delete found.note.clipTrimStart;
  delete found.note.clipTrimEnd;
  delete found.note.clipFadeIn;
  delete found.note.clipFadeOut;
  markDirty();
  renderAll();
  setStatus('Detached clip' + (clip ? ' "' + clip.name + '"' : '') + ' — note plays the synth again');
};

for (const [trackId, axis] of [['rollScrollY', 'y'], ['rollScrollX', 'x']]) {
  const track = $(trackId);
  if (!track) continue;
  track.addEventListener('pointerdown', (event) => beginRollScrollbarDrag(event, axis));
  track.addEventListener('wheel', (event) => {
    event.preventDefault();
    const wrap = $('roll-wrap');
    if (!wrap) return;
    if (axis === 'y') wrap.scrollTop += event.deltaY;
    else wrap.scrollLeft += event.deltaX || event.deltaY;
    updateRollScrollbars();
  }, { passive: false });
}
$('roll-wrap').addEventListener('scroll', updateRollScrollbars, { passive: true });
window.addEventListener('resize', updateRollScrollbars);
window.addEventListener('blur', () => endRollScrollbarDrag());

let keyResizeTimer = 0;
let lastKeyWidth = 0;
function scheduleKeyLayout() {
  clearTimeout(keyResizeTimer);
  keyResizeTimer = setTimeout(() => {
    const box = $('pianoKeys');
    if (!box) return;
    const w = box.clientWidth;
    if (w && w !== lastKeyWidth) { lastKeyWidth = w; renderPianoKeys(); }
  }, 60);
}
window.addEventListener('resize', scheduleKeyLayout);
if (window.ResizeObserver) {
  new ResizeObserver(scheduleKeyLayout).observe($('keyboard-bar'));
}

let keyWheelAccum = 0;
let keyWheelTimer = 0;
$('pianoKeys').addEventListener('wheel', (e) => {
  e.preventDefault();
  keyWheelAccum += e.deltaY;
  clearTimeout(keyWheelTimer);
  keyWheelTimer = setTimeout(() => { keyWheelAccum = 0; }, 180);
  const threshold = e.deltaMode === 1 ? 1 : 24;
  if (Math.abs(keyWheelAccum) < threshold) return;
  const dir = keyWheelAccum < 0 ? 1 : -1;
  keyWheelAccum = 0;
  const next = Math.max(0, Math.min(state.keyboardMaxOctave ?? 7, state.octave + dir));
  if (next !== state.octave) {
    state.octave = next;
    renderPianoKeys();
  }
}, { passive: false });

// Capture phase so the TME engine's canvas key listeners cannot swallow the
// Sound Tool shortcuts after the piano roll is focused.
window.addEventListener('keydown', (e) => {
  const target = e.target;
  const typing = target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA');
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); saveSong(); return; }
    if (k === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (k === 'y' && !typing) { e.preventDefault(); redo(); return; }
    if (k === 'e' && !typing) { e.preventDefault(); exportSongWav(); return; }
  }
  if (typing) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelectedNote(); return; }
  if (e.key === ' ') { e.preventDefault(); if (state.playing) stopPlayback(false); else playSong(); return; }
  const k = e.key.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(KEYBOARD_MAP, k) && !e.repeat) {
    e.preventDefault();
    if (state.pressedKeyMap.has(k)) return;
    const midi = 12 * (state.octave + 1) + KEYBOARD_MAP[k];
    state.pressedKeyMap.set(k, midi);
    liveNoteOn(midi, 0.85);
  }
}, true);
window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (state.pressedKeyMap.has(k)) {
    const midi = state.pressedKeyMap.get(k);
    state.pressedKeyMap.delete(k);
    liveNoteOff(midi);
  }
}, true);
window.addEventListener('blur', () => {
  for (const [k, midi] of [...state.pressedKeyMap]) { state.pressedKeyMap.delete(k); liveNoteOff(midi); }
});
window.addEventListener('beforeunload', () => {
  stopPlayback(false);
  stopClipPreview();
  stopNoteClipPreview();
  endRollScrollbarDrag();
  state.clipSamples.clear();
  const rec = state.audio.recording;
  if (rec.active) {
    clearInterval(rec.pollTimer);
    try {
      fetch('/api/sound/audio/record/stop', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', keepalive: true,
      }).catch(() => {});
    } catch { /* page is leaving */ }
  }
});

for (const id of ['presetSelect', 'micSourceSelect', 'clipSelect', 'snapSelect']) {
  const sel = $(id);
  if (sel) enhanceSelect(sel);
}

function centerRollOnActiveNotes() {
  const wrap = $('roll-wrap');
  if (!wrap) return;
  const notes = state.song.tracks.flatMap(t => t.notes);
  const midi = notes.length ? notes.reduce((sum, n) => sum + n.pitch, 0) / notes.length : 60;
  const range = rollRange();
  const y = (range.high - midi) * ROW_H;
  wrap.scrollTop = Math.max(0, Math.min(wrap.scrollHeight - wrap.clientHeight, Math.round(y - wrap.clientHeight / 2)));
  updateRollScrollbars();
}

function waitForTmeApi() {
  return new Promise((resolve, reject) => {
    if (typeof window.setGame === 'function' && typeof window.rect === 'function') return resolve();
    const started = performance.now();
    const timer = setInterval(() => {
      if (typeof window.setGame === 'function' && typeof window.rect === 'function') {
        clearInterval(timer);
        resolve();
      } else if (performance.now() - started > 8000) {
        clearInterval(timer);
        reject(new Error('TME engine did not load'));
      }
    }, 20);
  });
}

async function setupTmeEngine() {
  await waitForTmeApi();
  if (typeof window.fps === 'function') window.fps(60);
  window.setGame({
    update() {},
    draw() { paintPianoRollTme(); },
  });
  state.tmeReady = true;
}

// Restore project draft/session and load raw clip files.
(async () => {
  try {
    const saved = projectState.get('song', null);
    if (saved && saved.format === 'tmsong') {
      state.song = Core.normalizeSong(saved);
      state.activeTrackId = state.song.tracks[0]?.id || 'track-1';
      state.selectedClipId = state.song.clips[0]?.id || null;
      await loadClipRawFiles();
    }
  } catch (err) { console.warn('Sound session restore failed', err); }
  await refreshMicSources();
  renderAll();
  try {
    await setupTmeEngine();
  } catch (err) {
    console.warn('TME engine setup failed:', err);
    setStatus('Piano roll renderer unavailable: ' + err.message);
  }
  requestAnimationFrame(centerRollOnActiveNotes);
  if (window.ResizeObserver) {
    new ResizeObserver(() => drawPianoRoll()).observe($('roll-wrap'));
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) drawPianoRoll(); });
  setStatus(`Sound Tool ready — presets: ${Engines.GM_INSTRUMENTS.length} Western + ${Engines.CHINESE_INSTRUMENTS.length} Chinese instruments; engines: Karplus-Strong, bowed waveguide, wind waveguide, modal, FM, additive, subtractive, drums`);
})();

// Expose a small API for tests and automation.
window.TmgSoundApp = {
  state, Core, Engines, VoiceDenoiser,
  addNote, deleteSelectedNote, getActiveTrack: activeTrack, currentInstrumentParams,
  playSong, stopPlayback, exportSongWav, exportClipWav, importWavArrayBuffer, createClipFromRaw,
  selectedClip, processedClipSamples, renderAll, drawPianoRoll, saveSong, loadSongText,
  liveNoteOn, liveNoteOff, panicAll, startRecording, stopRecording, applyClipControls, refreshMicSources,
  showInspectorTab, deleteNoteAtPoint, attachClipToNote, dropClipAtPoint, selectClipById,
  renderNoteClipEditor, updateNoteClipField, previewNoteClip, selectedNoteWithClip, noteClipEffective,
  updateRollScrollbars,
  rollMetrics: () => { const range = rollRange(); return { labelW: LABEL_W, rowH: ROW_H, zoom: state.zoom, low: range.low, high: range.high }; },
  getSong: () => state.song, setActiveTrack: (id) => { state.activeTrackId = id; renderAll(); },
};
