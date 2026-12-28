# Sound Tool

Sound Tool is TMG's built-in music workspace (**Tool → Sound Tool**). It edits notes on a piano roll, records or imports audio clips, attaches clips to notes, trims and fades them, and exports 16-bit 48 kHz WAV files for TSL/TME games.

The piano roll is drawn through the **TME host runtime** (Canvas 2D facade for built-in tools; games run TSLB bytecode in WebAssembly). Waveforms in the inspector are SVG.

---

## Layout

| Area | Purpose |
|---|---|
| **Top bar** | File/Edit menus, song name, audio status and save status |
| **Transport** | Play/Stop, Tempo (BPM), Loop and loop range, Metronome, Snap, playhead time |
| **Left inspector** | Three tabs: **Instruments**, **Clips**, **Note Clip** |
| **Track bar** | Track tabs (click to switch), `+ Track`, `− Track` |
| **Piano Roll** | Click empty grid to add a note, drag notes to move, drag the right edge to resize, right-click to remove. Custom overlay scrollbars (vertical/horizontal) sit flush with the roll edges/corner and support thumb dragging, track clicks and wheel scrolling |
| **Mixer** | Track name, Volume, Pan, Reverb, Delay, Mute, Solo (collapsible) |
| **Piano keyboard** | Full-width keyboard with fixed-width keys (~43–44px); width-dependent octaves; scroll the wheel over the keys to change octave |
| **Status bar** | Status message and track/note/clip summary |

### Instruments tab

- Choose a preset from **Western instruments** or **Chinese instruments**
- All instrument names are in English
- **Live Audition**: Audition C4, Stop Notes, level meter and keyboard shortcut hint
- **Sound Parameters**: engine parameters (brightness, formant, attack, release, gain, etc.)
- Save customised presets with **Save Preset** (stored in `.tmsong` under `customPresets`)

### Clips tab

- **Record & Import**: Import WAV, Record/Stop, count-in, microphone selector, meter, voice denoise (off by default; raw audio is always preserved)
- **Clip Library**: selected clip, draggable clip chips, SVG clip waveform
- **Clip Settings**: start beat, offset/duration, fade in/out, gain, pan, denoise; Apply, Trim, Normalize, Reverse, Preview, Export Clip WAV, Delete clip

### Note Clip tab

Shown when a note with an attached clip is selected (dropping a clip on a note opens this tab automatically).

- SVG waveform of the audible region with fade guides
- **Trim start / Trim end** cut audio from the beginning/end without changing the raw file
- **Fade in / Fade out** ramp the start/end of the sound (default 0.05 s, or one quarter of a short clip)
- **Audible length** shows the remaining duration after trimming
- **Preview** plays only that note through the same engine as playback/export
- **Detach clip** removes the clip from the note so it plays the synth again

---

## Working with notes

- Click empty grid to add a note at the current snap value
- Drag notes to move them in time/pitch; drag the right edge to change length
- Click to select a note, then press `Delete`/`Backspace`, or right-click a note to remove it
- Touching notes can be deleted individually: select the note first, then right-click on/near the shared edge to delete the selected note
- Notes with an attached clip draw a **waveform** inside the note bar (translucent dark bars), including the fade shape
- Note labels are anchored at the left and vertically centred in the bar

---

## Recorded/imported audio on notes

1. Open **Clips** and record audio or **Import WAV**
2. Drag a **clip chip** from the Clip Library onto a note (or drop it on empty grid to create a new note with that sound)
3. The **Note Clip** tab opens for adjustments:
   - `Trim start` / `Trim end` — cut from the front/back (seconds)
   - `Fade in` / `Fade out` — fade length in seconds
4. Click **Preview** to audition that note, or **Play** for the whole song

Playback/export behaviour:

- A note-attached clip plays as a one-shot layer on the note's track, starting at the note position and scaled by note velocity
- An attached clip is not mixed again as a standalone timeline clip
- Per-note fields stored in `.tmsong`:
  - `clipId` — attached clip
  - `clipTrimStart`, `clipTrimEnd` — seconds trimmed from the start/end of the clip's effective range (after the clip's offset/duration)
  - `clipFadeIn`, `clipFadeOut` — note-level fade lengths in seconds
- Playback and export WAV use the same `audio-core.js` renderer, so they sound identical
- Deleting a clip removes `clipId` and trim/fade fields from its notes and frees the raw sample memory; those notes play the synth again
- Raw files in `sound/clips/` and `.tmsong` files in `sound/` are never copied into `dist/` or the game pack

---

## Instruments

- **Western instruments**: 34 curated General MIDI instruments covering piano, organ, guitar, bass, strings, choir, brass, winds, leads, pads, effects and drums
  - English names such as `1. Acoustic Grand Piano`, `119. Synth Drum`
  - Legacy `.tmsong` files referencing `gm-1`…`gm-120` still load through `presetForProgram()`; programs outside the curated list keep their legacy English GM name
- **Chinese instruments**: 11 instruments — `Erhu`, `Guzheng`, `Pipa`, `Dizi`, `Xiao`, `Suona`, `Yangqin`, `Sheng`, `Hulusi`, `Gong`, `Cha cymbals`
- All sounds are synthesized in code with Karplus-Strong, bowed waveguide, wind waveguide, modal, FM, additive, subtractive and drum engines (no SoundFont)
- Tuning details and references: [TUNING.md](../tool/sound/TUNING.md)

---

## Keyboard

- Full-width piano keyboard with no left-side text or octave buttons
- Key width stays constant (~43–44px); the number of octaves adjusts to the window width
- Scroll the mouse wheel over the keys to move the octave up/down
- Computer keys: `A W S E D F T G Y H U J K O L P` (AudioWorklet synth), `Space` play/stop, `Delete` delete selected note

---

## File menu and shortcuts

| Action | How |
|---|---|
| New Song | File → New Song |
| Open/Save `.tmsong` | File → Open `.tmsong…` / Save `.tmsong` (`Ctrl+S`) |
| Import WAV | File → Import WAV… |
| Export Song WAV | File → Export Song WAV… (`Ctrl+E`) |
| Export Clip WAV | File → Export Clip WAV… |
| Undo/Redo | `Ctrl+Z` / `Ctrl+Y` or `Ctrl+Shift+Z` |
| Play/Stop | `Space` / Stop button |
| Delete note | `Delete` / `Backspace` / right-click |

Output files:

- Auto-saved draft: `.sound-session.json` in the project
- Songs: `sound/*.tmsong`
- Raw clips: `sound/clips/*.wav`
- Exported WAV: 16-bit 48 kHz (default folder `assets/`)

---

## View menu docs and Input APIs

- **View → Sound Tool Docs** opens `docs/SOUND_TOOL.md` via `/docs/sound.json`
- `hitbox(x, y, boxX, boxY, boxWidth, boxHeight)` checks whether a finger/mouse point is inside a box and returns `true`/`false`
- `checkhit(ax, ay, aw, ah, bx, by, bw, bh)` checks AABB collision between two boxes and returns `true`/`false`
- Both APIs are available in the TME runtime (WebAssembly VM + Canvas 2D host), documented in **TME Docs** and **API Docs**, and validated by the TSL strict compiler
- Additional design notes: [plans/INPUT_AND_COLLISION_PLAN.md](plans/INPUT_AND_COLLISION_PLAN.md)

---

## Architecture and tests

- `tool/sound/index.html`, `style.css`, `app.js` — UI, TME piano roll, custom scrollbars, clip drag/drop, Note Clip editor, waveforms
- `tool/sound/audio-core.js` — normalize/serialize `.tmsong`, clip edits, `renderSong()` (synth + clips + note clips + trim/fade)
- `tool/sound/synth-engines.js` — synth engines, English instrument names, `GM_INSTRUMENTS`, `CHINESE_INSTRUMENTS`, `presetForProgram()`
- `TME/tme/src/temf/runtime.js` — TME host runtime (WebAssembly TSLB VM + Canvas 2D renderer), including input/audio/preload APIs
- `TME/tme/templates/web/temf.wasm` — TMR VM compiled to WebAssembly; `TME/tme/src/build/wasm-bundle.js` embeds TSLB and the font table as custom sections in `game.wasm`
- `server/router.js` — `/tme/*` engine routes and PipeWire/PulseAudio capture API (`pactl`/`parec`)

Run tests locally:

```bash
node tests/sound-core.test.mjs
node --test tests/sound-voice-denoiser.test.mjs tests/sound-audio.test.cjs
TMG_CHROMIUM=/usr/bin/brave-origin-stable node --test tests/sound-browser.cjs
```
