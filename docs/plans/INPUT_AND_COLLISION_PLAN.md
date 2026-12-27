# Input Hit-Test and Collision Plan

Status: **implemented in the TME runtime + TSL strict compiler** (latest update: `hitbox` and `checkhit` only — no extra input APIs).

## 1. Implemented APIs

Both functions are TME engine APIs usable from TSL and from game JavaScript (`window.hitbox`, `window.checkhit`) on both WebGL and WebGPU. They return **boolean `true` / `false`** only.

### 1.1 `hitbox(x, y, boxX, boxY, boxWidth, boxHeight)` — finger/mouse inside a box

Checks whether pointer/finger position `(x, y)` is inside the box `(boxX, boxY, boxWidth, boxHeight)`.

- Returns `true` when `boxX <= x < boxX + boxWidth` and `boxY <= y < boxY + boxHeight`
- Half-open bounds `[x, x+w)` / `[y, y+h)` so the right/bottom edge is not double-counted
- Returns `false` for non-number, `NaN` or `Infinity` inputs
- Returns `false` when `boxWidth <= 0` or `boxHeight <= 0`
- Mouse: `hitbox(mouse.x, mouse.y, bx, by, bw, bh)`
- Touch: `hitbox(touch.x(id), touch.y(id), bx, by, bw, bh)`

```tsl
if hitbox(mouse.x, mouse.y, 100, 100, 120, 50):
  print("mouse in button")

if touch.down(0) and hitbox(touch.x(0), touch.y(0), 100, 100, 120, 50):
  startGame()
```

### 1.2 `checkhit(ax, ay, aw, ah, bx, by, bw, bh)` — box collision

Takes position (`x`, `y`) and size (`width`, `height`) for box A and box B and returns whether they overlap.

- AABB overlap: `ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by`
- Touching edges (`ax + aw === bx` or `ay + ah === by`) are **not** a collision (`false`)
- Returns `false` for non-finite values or sizes `<= 0`
- Pure arithmetic with no object allocation per call (no memory leak)

```tsl
set hit = checkhit(playerX, playerY, 50, 50, enemyX, enemyY, 40, 40)
if hit:
  print("collision!")
```

## 2. Runtime support

| File | Change |
|---|---|
| `TME/tme/src/temf/runtime-webgl.js` | `hitbox()`, `checkhit()` and `window.hitbox`, `window.checkhit` exports |
| `TME/tme/src/temf/runtime-webgpu.js` | Same functions for the WebGPU backend |
| `TME/tme/src/build/compact-runtime.js` | Game builds copy/compact both runtime files, so the APIs ship in `dist/temf-*.js` automatically |
| `TME/api.json`, `api.json` | API entries with parameters/return descriptions for API Docs, autocomplete, signature help and hover |
| `public/docs/tme.json`, `TSL/SPEC.md` | TME docs and TSL specification document both APIs |

## 3. Strict compiler checks (TSL)

`TSL/src/strict.js` is shared by the CLI, `tme build`, `/api/tsl/diagnose` and editor diagnostics:

- Registers `hitbox` (6 arguments) and `checkhit` (8 arguments) in `ENGINE_SIGNATURES`
- Wrong argument count → error `TSL220`
- Non-number arguments (string / boolean / array / object) for `hitbox` / `checkhit` → error `TSL243`
- Constant box width/height `<= 0` → error `TSL244`
- Misspelled function names (for example `hitbxo`) → `Undefined function` (`TSL221`)
- Calling engine APIs inside a `createThread` handler → error `TSL238`
- Declaring variables/functions named `hitbox` or `checkhit` → reserved name error (`TSL210`)
- Expression type inference was extended (comparisons/logical → boolean, number arithmetic → number) without changing generated JavaScript for valid programs

## 4. Memory / resource cleanup checks

- **TME runtime audio cache (`runtime-webgl.js` / `runtime-webgpu.js`)**
  - Each SFX acquires a cache reference and releases it on `onended` or `audio.stop()` / scene changes
  - BGM stop / track change / `unload()` releases the previous reference and disconnects the source
  - `_releaseAudioIfUnused()` deletes both `_audioCache` and `_audioUsage` when unused
  - `preload()` skips duplicate texture/audio loads
  - `unload()` removes textures/images/bind groups/pending draws and releases audio cache references
- **TSL thread runtime (`TSL/src/generator.js`)**
  - `stopThread()` clears `onmessage` and pending callbacks, terminates the worker and revokes its object URL
  - `pagehide` cleanup terminates workers and revokes URLs when leaving the page
- **Sound Tool (`tool/sound/app.js`)**
  - Deleting a clip removes its raw sample entry from `clipSamples`
  - Loading a session clears old `clipSamples` before loading the new set
  - `stopClipPreview()` / `stopNoteClipPreview()` / `panicAll()` / `beforeunload` stop and disconnect audio nodes
  - Custom scrollbar removes pointer listeners and pointer capture after drag/blur
- **`hitbox` / `checkhit`** allocate no objects per call

## 5. Test coverage

- `TME/tests/browser-smoke.cjs`: runs on WebGL and WebGPU; checks `hitbox` (inside, right/bottom edge false, zero size false, invalid false) and `checkhit` (overlap true, touching edge false, zero size false, invalid false)
- `TSL/tests/strict/strict.test.js`: valid/invalid calls, wrong argument count, wrong types, zero box size, typo detection, handler restriction
- `tests/sound-browser.cjs`: custom scrollbar drag, clip memory cleanup, preview node cleanup
- `tests/docs-browser.cjs`: Sound Tool docs open in a docs tab (the Input plan is intentionally not in the View menu)
