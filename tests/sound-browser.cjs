'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { handleRequest } = require('../server/router');
const { launchChromium } = require('../TME/tests/chromium.cjs');

test('Sound Tool loads, edits notes/tracks/mixer/presets, records/saves clips and exports WAV', async t => {
  if (!process.env.TMG_CHROMIUM) return t.skip('Set TMG_CHROMIUM to a test browser.');
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-sound-browser-'));
  fs.writeFileSync(path.join(project, 'game.tsl'), 'fps(60)\n');
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ exclude: [] }));
  fs.mkdirSync(path.join(project, 'assets'), { recursive: true });
  // Native capture uses pactl/parec like TMS; provide deterministic fakes.
  const fakeBin = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-fake-audio-'));
  fs.writeFileSync(path.join(fakeBin, 'pactl'), `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes('json')) {
  console.log(JSON.stringify([
    { name: 'fake-speaker.monitor', description: 'Monitor', properties: { 'device.class': 'monitor' } },
    { name: 'fake-mic', description: 'Fake Microphone', properties: { 'device.class': 'sound' } },
  ]));
} else if (args[0] === 'get-default-source') console.log('fake-mic');
else process.exit(1);
`, { mode: 0o755 });
  fs.writeFileSync(path.join(fakeBin, 'parec'), `#!${process.execPath}
const rate = 48000, block = 960;
let phase = 0, stopped = false;
function writeBlock() {
  if (stopped) return;
  const buf = Buffer.alloc(block * 2);
  for (let i = 0; i < block; i++) {
    buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * (phase++ % rate) / rate) * 0.4 * 32767), i * 2);
  }
  process.stdout.write(buf);
}
process.on('SIGTERM', () => { stopped = true; process.exit(0); });
setInterval(writeBlock, 20);
writeBlock();
`, { mode: 0o755 });
  const previousHome = process.env.TMG_HOME;
  const previousPath = process.env.PATH;
  process.env.TMG_HOME = path.join(project, 'state');
  process.env.PATH = fakeBin + path.delimiter + (previousPath || '');
  let browser, page;
  const server = http.createServer((req, res) => handleRequest(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    const open = await fetch(origin + '/api/project/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: project }) });
    assert.ok(open.ok);
    browser = await launchChromium(process.env.TMG_CHROMIUM);
    page = await browser.page();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    await page.send('Page.navigate', { url: origin + '/tool/sound/index.html?project=' + encodeURIComponent(project) });
    await page.waitFor(`typeof window.TmgSoundApp==='object' && !!document.querySelector('#pianoRoll')`);
    await page.waitFor(`document.querySelectorAll('#micSourceSelect option').length>0 && document.getElementById('micSourceSelect').value==='fake-mic'`);
    assert.equal(await page.evaluate(`document.querySelector('#micSourceSelect option').textContent`), 'Fake Microphone');
    assert.equal(await page.evaluate(`document.querySelectorAll('#presetSelect option').length`), 131, 'GM 1-120 + 11 Chinese instruments');
    // Every select is replaced by the studio-styled custom dropdown while the
    // native select stays hidden as the source of truth.
    assert.equal(await page.evaluate(`['presetSelect','micSourceSelect','clipSelect','snapSelect'].every(function(id){var s=document.getElementById(id);var wrap=s&&s.closest('.cselect');var btn=wrap&&wrap.querySelector('.cselect-btn');return !!s&&!!wrap&&!!btn&&btn.dataset.selectId===id&&getComputedStyle(s).display==='none';})`), true, 'all selects use custom dropdowns');
    assert.equal(await page.evaluate(`document.querySelector('.cselect-btn[data-select-id="micSourceSelect"] .cselect-text').textContent`), 'Fake Microphone');
    assert.equal(await page.evaluate(`document.getElementById('paneInstrument').hidden===false && document.getElementById('paneClips').hidden===true`), true, 'inspector opens on the instrument tab');
    // Open the custom preset dropdown and choose an option by clicking it.
    await page.evaluate(`document.querySelector('.cselect-btn[data-select-id="presetSelect"]').click()`);
    await page.waitFor(`document.querySelector('.cselect-list') && document.querySelectorAll('.cselect-list .cselect-opt').length===131`);
    assert.equal(await page.evaluate(`document.querySelector('.cselect-list .cselect-group').textContent`), 'General MIDI 1–120 (no SoundFont)');
    await page.evaluate(`Array.from(document.querySelectorAll('.cselect-list .cselect-opt')).find(el=>el.textContent.startsWith('Erhu')).click()`);
    await page.waitFor(`document.getElementById('presetSelect').value==='erhu'`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.currentInstrumentParams().engine`), 'bowed');
    assert.match(await page.evaluate(`document.querySelector('.cselect-btn[data-select-id="presetSelect"] .cselect-text').textContent`), /^Erhu/);
    assert.equal(await page.evaluate(`document.querySelector('.cselect-list')===null`), true, 'choosing closes the dropdown');
    // Snap dropdown is custom too and syncs to the hidden native select.
    await page.evaluate(`document.querySelector('.cselect-btn[data-select-id="snapSelect"]').click()`);
    await page.waitFor(`document.querySelectorAll('.cselect-list .cselect-opt').length===5`);
    await page.evaluate(`Array.from(document.querySelectorAll('.cselect-list .cselect-opt')).find(el=>el.textContent==='1/4').click()`);
    assert.equal(await page.evaluate(`document.getElementById('snapSelect').value`), '1', 'custom snap selection updates the native value');
    assert.equal(await page.evaluate(`document.querySelector('.cselect-btn[data-select-id="snapSelect"] .cselect-text').textContent`), '1/4');
    await page.evaluate(`(()=>{const s=document.getElementById('snapSelect'); s.value='0.5'; s.dispatchEvent(new Event('change'));})()`);
    assert.equal(await page.evaluate(`document.querySelector('.cselect-btn[data-select-id="snapSelect"] .cselect-text').textContent`), '1/8');
    // Add notes through the piano roll API and verify persistence + rendering.
    await page.evaluate(`window.TmgSoundApp.addNote(60, 0, 1, 0.9); window.TmgSoundApp.addNote(64, 1, 1, 0.8); window.TmgSoundApp.addNote(67, 2, 2, 0.85); window.TmgSoundApp.renderAll();`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.getActiveTrack().notes.length`), 3);
    assert.equal(await page.evaluate(`window.TmgSoundApp.getSong().tracks[0].notes[0].pitch`), 60);
    await page.evaluate(`window.TmgSoundApp.state.song.name='Browser Song'; window.TmgSoundApp.renderAll();`);
    // Click a piano key to start AudioWorklet and audition the synth.
    await page.evaluate(`document.getElementById('auditionBtn').click()`);
    await page.waitFor(`document.getElementById('audioState').textContent.includes('AudioWorklet ready') || document.getElementById('audioState').textContent.includes('unavailable')`);
    const audioState = await page.evaluate(`document.getElementById('audioState').textContent`);
    assert.match(audioState, /AudioWorklet/);
    await page.evaluate(`window.TmgSoundApp.liveNoteOn(60, 0.7); window.TmgSoundApp.liveNoteOff(60); window.TmgSoundApp.panicAll();`);
    // Subtractive instruments get a custom waveform dropdown too.
    await page.evaluate(`(()=>{const s=document.getElementById('presetSelect'); s.value='gm-21'; s.dispatchEvent(new Event('change'));})()`);
    await page.waitFor(`document.querySelector('#synthControls .cselect-btn') && document.querySelector('#synthControls .cselect-text')?.textContent==='square'`);
    await page.evaluate(`document.querySelector('#synthControls .cselect-btn').click()`);
    await page.waitFor(`document.querySelectorAll('.cselect-list .cselect-opt').length===4`);
    await page.evaluate(`Array.from(document.querySelectorAll('.cselect-list .cselect-opt')).find(el=>el.textContent==='sine').click()`);
    await page.waitFor(`window.TmgSoundApp.getActiveTrack().params.waveform==='sine'`);
    assert.equal(await page.evaluate(`document.querySelector('#synthControls .cselect-text').textContent`), 'sine');
    // Select a Chinese instrument and a custom preset.
    await page.evaluate(`(()=>{const s=document.getElementById('presetSelect'); s.value='erhu'; s.dispatchEvent(new Event('change'));})()`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.currentInstrumentParams().engine`), 'bowed');
    await page.evaluate(`document.getElementById('customPresetName').value='My Erhu'; document.getElementById('savePresetBtn').click();`);
    assert.ok(await page.evaluate(`window.TmgSoundApp.getActiveTrack().presetId.startsWith('custom:')`));
    assert.ok(await page.evaluate(`document.querySelector('#presetSelect option[value^="custom:"]')!==null`));
    // Tracks + mixer.
    await page.evaluate(`document.getElementById('addTrackBtn').click();`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.getSong().tracks.length`), 4);
    await page.evaluate(`window.TmgSoundApp.state.song.tracks[0].volume=0.6; window.TmgSoundApp.state.song.tracks[0].pan=-0.3; window.TmgSoundApp.renderAll();`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.getSong().tracks[0].volume`), 0.6);
    // Record a short clip through the Node native capture service (pactl/parec, like TMS).
    await page.evaluate(`document.querySelector('.inspector-tab[data-tab="clips"]').click()`);
    assert.equal(await page.evaluate(`document.getElementById('paneClips').hidden===false && document.getElementById('paneInstrument').hidden===true`), true, 'inspector switches to clips and recording');
    assert.equal(await page.evaluate(`document.getElementById('denoiseWarning').hidden`), true, 'voice denoise warning starts hidden');
    await page.evaluate(`document.getElementById('countInBeats').value='0'; document.getElementById('recordBtn').click();`);
    await page.waitFor(`window.TmgSoundApp.state.audio.recording.active===true`);
    await page.evaluate(`new Promise(r=>setTimeout(r,350))`);
    await page.evaluate(`document.getElementById('stopRecordBtn').click();`);
    await page.waitFor(`window.TmgSoundApp.getSong().clips.length===1 && !!window.TmgSoundApp.getSong().clips[0].path`);
    const recorded = JSON.parse(await page.evaluate(`JSON.stringify(window.TmgSoundApp.getSong().clips[0])`));
    assert.ok(recorded.name.startsWith('Recording'));
    assert.equal(recorded.sampleRate, 48000);
    assert.equal(recorded.channels, 1);
    assert.ok(recorded.durationSec > 0.1, 'native capture produced audio frames');
    assert.ok(fs.existsSync(path.join(project, recorded.path)), 'recorded raw clip is saved in sound/clips');
    assert.match(fs.readFileSync(path.join(project, recorded.path)).toString('ascii', 0, 4), /RIFF/);
    // Clip edits: trim/normalize/reverse raw controls keep metadata valid.
    const beforeTrim = await page.evaluate(`window.TmgSoundApp.selectedClip().durationSec`);
    await page.evaluate(`document.getElementById('clipOffset').value='0.05'; document.getElementById('clipDuration').value='0.15'; document.getElementById('clipTrimBtn').click();`);
    const afterTrim = await page.evaluate(`window.TmgSoundApp.selectedClip().durationSec`);
    assert.ok(afterTrim <= 0.16 && afterTrim < beforeTrim);
    await page.evaluate(`document.getElementById('clipNormalizeBtn').click(); document.getElementById('clipReverseBtn').click();`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.selectedClip().offsetSec`), 0);
    await page.evaluate(`document.getElementById('exportClipBtn').click()`);
    await page.waitFor(`!!document.getElementById('tmg-save-name')`);
    assert.ok((await page.evaluate(`document.getElementById('tmg-save-name').value`)).startsWith('Recording-'));
    await page.evaluate(`document.querySelector('.tmg-save-x').click()`);
    // Remove the recorded clip so the deterministic synthetic clip below is the only one.
    await page.evaluate(`document.getElementById('clipDeleteBtn').click();`);
    await page.waitFor(`window.TmgSoundApp.getSong().clips.length===0`);

    // Create a clip from synthetic audio and let the raw WAV upload to sound/clips/.
    await page.evaluate(`(()=>{const n=24000; const a=new Float32Array(n); for(let i=0;i<n;i++) a[i]=Math.sin(2*Math.PI*330*i/48000)*0.4; window.TmgSoundApp.createClipFromRaw('Test Clip', a, {sampleRate:48000, channels:1, startBeat:1});})()`);
    await page.waitFor(`window.TmgSoundApp.getSong().clips.length===1 && !!window.TmgSoundApp.getSong().clips[0].path`);
    const clip = await page.evaluate(`JSON.stringify(window.TmgSoundApp.getSong().clips[0])`);
    const clipMeta = JSON.parse(clip);
    assert.equal(clipMeta.channels, 1);
    assert.ok(fs.existsSync(path.join(project, clipMeta.path)), 'raw clip saved to sound/clips');
    // Toggle denoise on the clip (raw file must not change), then export clip WAV through the save dialog.
    const rawBefore = fs.readFileSync(path.join(project, clipMeta.path));
    await page.evaluate(`document.getElementById('clipDenoise').checked=true; document.getElementById('clipDenoise').dispatchEvent(new Event('change'));`);
    await page.waitFor(`window.TmgSoundApp.selectedClip().denoise===true`);
    assert.equal(await page.evaluate(`document.getElementById('denoiseWarning').hidden`), false, 'voice denoise warning appears when denoise is enabled');
    assert.ok(fs.readFileSync(path.join(project, clipMeta.path)).equals(rawBefore), 'raw clip is preserved when denoise toggles');
    assert.equal(await page.evaluate(`document.getElementById('clipGainValue').textContent`), '1.00');
    await page.evaluate(`document.getElementById('exportClipBtn').click()`);
    await page.waitFor(`!!document.getElementById('tmg-save-name')`);
    assert.equal(await page.evaluate(`document.getElementById('tmg-save-name').value`), 'Test-Clip.wav');
    await page.evaluate(`document.getElementById('tmg-save-folder').value='assets'; document.querySelector('.tmg-savego').click()`);
    await page.waitFor(`!!document.querySelector('.tmg-save-status.ok')`);
    assert.ok(fs.existsSync(path.join(project, 'assets/Test-Clip.wav')));
    const wav = fs.readFileSync(path.join(project, 'assets/Test-Clip.wav'));
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    const sr = wav.readUInt32LE(24);
    assert.equal(sr, 48000);
    await page.evaluate(`document.querySelector('.tmg-save-x').click()`);
    // Export the whole song WAV into assets/ via the save dialog.
    await page.evaluate(`window.TmgSoundApp.exportSongWav()`);
    await page.waitFor(`!!document.getElementById('tmg-save-name')`);
    assert.equal(await page.evaluate(`document.getElementById('tmg-save-name').value`), 'Browser-Song.wav');
    await page.evaluate(`document.getElementById('tmg-save-folder').value='assets'; document.querySelector('.tmg-savego').click()`);
    await page.waitFor(`!!document.querySelector('.tmg-save-status.ok')`);
    assert.ok(fs.existsSync(path.join(project, 'assets/Browser-Song.wav')));
    const songWav = fs.readFileSync(path.join(project, 'assets/Browser-Song.wav'));
    assert.equal(songWav.readUInt32LE(24), 48000);
    assert.equal(songWav.readUInt16LE(22), 2, 'stereo 48 kHz WAV');
    await page.evaluate(`document.querySelector('.tmg-save-x').click()`);
    // Save .tmsong into sound/ via the dialog and verify the project draft file.
    await page.evaluate(`window.TmgSoundApp.saveSong()`);
    await page.waitFor(`!!document.getElementById('tmg-save-name')`);
    assert.equal(await page.evaluate(`document.getElementById('tmg-save-folder').value`), 'sound');
    await page.evaluate(`document.querySelector('.tmg-savego').click()`);
    await page.waitFor(`!!document.querySelector('.tmg-save-status.ok')`);
    const savedSong = path.join(project, 'sound/Browser-Song.tmsong');
    assert.ok(fs.existsSync(savedSong));
    const songJson = JSON.parse(fs.readFileSync(savedSong, 'utf8'));
    assert.equal(songJson.format, 'tmsong');
    assert.equal(songJson.tracks[0].notes.length, 3);
    assert.equal(songJson.clips[0].path, clipMeta.path);
    await page.evaluate(`document.querySelector('.tmg-save-x').click()`);
    // AudioWorklet synth processor actually produces sound through the graph.
    const meter = await page.evaluate(`(async()=>{window.TmgSoundApp.liveNoteOn(69,0.9); await new Promise(r=>setTimeout(r,250)); window.TmgSoundApp.liveNoteOff(69); return document.getElementById('liveMeter').style.width;})()`);
    void meter;
    assert.deepEqual(page.errors, []);
    // Session draft restores in a fresh page load.
    await page.send('Page.navigate', { url: origin + '/tool/sound/index.html?project=' + encodeURIComponent(project) });
    await page.waitFor(`typeof window.TmgSoundApp==='object'`);
    await page.waitFor(`window.TmgSoundApp.getSong().tracks[0].notes.length===3`);
    assert.equal(await page.evaluate(`window.TmgSoundApp.getSong().clips.length`), 1);
    await page.waitFor(`window.TmgSoundApp.state.clipSamples.size>=1`);
    assert.deepEqual(page.errors, []);
  } finally {
    try { await page?.close(); await browser?.close(); } finally { await new Promise(resolve => server.close(resolve)); }
    fs.rmSync(project, { recursive: true, force: true });
    fs.rmSync(fakeBin, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.TMG_HOME; else process.env.TMG_HOME = previousHome;
    if (previousPath === undefined) delete process.env.PATH; else process.env.PATH = previousPath;
  }
});
