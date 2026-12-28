# TMG Test Checklist

- Tested code: `a5e19cf` + working-tree changes for configurable APK signing key details and delete/recreate, Sound Tool scrollbars flush with the edges, and the TMG Settings divider removed (TMG 1.0.0, TME runtime 0.1.4)
- Environment: Linux (Wayland), Node.js v26.15.1, browser `brave-origin-stable`, TMR runtime `0.1.4`, TMR dev VM `tmr-vm` built from TMG-Runtime `6a2c26c`
- Runner: `./scripts/test-all.sh`
- Result: **27 passed, 0 failed, 0 skipped**

| # | System | Checklist item / test suite | Command | Result |
|---|---|---|---|---|
| 1 | TMG app / Docs | Markdown renderer, View menu Sound Tool Docs, docs routes | `node --test tests/docs-markdown.test.cjs` | ✅ PASS (4 tests) |
| 2 | TMG app / State | JSON app state file storage, validation, symlink protection | `node --test tests/json-state-files.cjs` | ✅ PASS |
| 3 | TMG app / Project settings | `.tmeconfig` read/write, exclusions, native settings | `node --test tests/project-settings-files.cjs` | ✅ PASS |
| 4 | TMG app / GitHub | Push service validation, commit/push, key removal, safe local revert (clean tree + previous commit required) | `node --test tests/github-push.test.cjs` | ✅ PASS |
| 5 | TMG app / Android signing key API | `GET`/`POST`/`DELETE /api/native/android-key`, configurable subject/validity validation; RSA key size from build-settings.conf; auto random serial, SHA-256 fingerprint, reuse, delete and recreate, per-App-ID isolation without Java | `node --test tests/android-key.test.cjs` | ✅ PASS |
| 6 | TMG app / HTML export | Linux/Windows/HTML game export packaging, zip/launcher | `node --test tests/game-export.cjs` | ✅ PASS (4 tests) |
| 7 | TMG app / Docs UI | Docs tabs, caching, scroll/topic/search/filter retention, tool frames | `node --test tests/docs-browser.cjs` | ✅ PASS |
| 8 | TMG app / Explorer | Tree expand/collapse, create/rename/delete, drag/drop, context menu, hidden TSL | `node --test tests/explorer-browser.cjs` | ✅ PASS |
| 9 | TMG app / GitHub UI | Push dialog, vertically centered `← Back` button, Revert Last Commit flow/status, key cleared | `node --test tests/github-browser.cjs` | ✅ PASS |
| 10 | TMG app / State UI | Cross-window JSON state sync and refresh | `node --test tests/json-state-browser.cjs` | ✅ PASS |
| 11 | TMG app / Language | `tmg.en`/`tmg.th`, TMG Settings language switch, no divider above Display language, persistence, automatic `.th`/`tmg.zz` detection | `node --test tests/language-browser.cjs` | ✅ PASS |
| 12 | TMG app / Project lifecycle | Start screen, New/Open project, loading bar timing, recent projects, restore | `node --test tests/project-loading-browser.cjs` | ✅ PASS |
| 13 | TMG app / Project settings UI | Project Settings modal, validation, persistence, APK signing key section (all certificate fields, create/verify, paths, fingerprint, reuse, two-step delete + recreate), tool project picker | `node --test tests/project-settings-browser.cjs` | ✅ PASS |
| 14 | Tools / Pixel, Map, Tileset | Pixel editor, Tile Map, Tile Set tool behavior and shared theme | `node --test tests/tile-tools-browser.cjs` | ✅ PASS |
| 15 | Tools / Project state | Tool project state flush/restore, WebGL canvas tools | `node --test tests/tool-project-state-browser.cjs` | ✅ PASS |
| 16 | Sound Tool / Core | 45 presets, synth engines, tuning, loudness calibration, WAV/clip edits, note clips trim/fade | `node tests/sound-core.test.mjs` | ✅ PASS (14 tests) |
| 17 | Sound Tool / Voice denoiser | Latency compensation and denoise behavior | `node --test tests/sound-voice-denoiser.test.mjs` | ✅ PASS (18 tests with audio DSP) |
| 18 | Sound Tool / Audio DSP | WAV encode/decode, resample, fade/gain/trim/reverse | `node --test tests/sound-audio.test.cjs` | ✅ PASS |
| 19 | Sound Tool / Browser UI | TME host canvas roll, custom scrollbars flush with the roll edges/corner, full-width keyboard, clip drag/waveform/trim/fade, Note Clip, memory cleanup, TME font mime | `node --test tests/sound-browser.cjs` | ✅ PASS (2 tests) |
| 20 | TSL / Strict compiler | Undefined names, args/types, strict engine API rules, thread cleanup, diagnostics | `node TSL/tests/strict/strict.test.js` | ✅ PASS (120 tests) |
| 21 | TSL / Compiler pipeline | Lexer, parser, AST, validator, generator, variable semantics, CLI, integration | `node --test TSL/tests/{lexer,parser,ast,validator,generator,cli,integration}/**/*.test.js` | ✅ PASS (9 test files) |
| 22 | TME / Runtime unit | Build/config, wasm bundle/font table, keyboard/mouse/touch/audio/render/game loop | `node --test TME/tests/*.test.js TME/tests/*.test.cjs` | ✅ PASS (87 tests) |
| 23 | TME / Browser runtime | WebAssembly TSLB VM + Canvas 2D host (game.wasm with TSLB/font custom sections), audio, input, `hitbox`/`checkhit`, cleanup | `node --test TME/tests/browser-smoke.cjs` | ✅ PASS (1 test, both backends) |
| 24 | Native export / TMR | TMPK, PNG/WAV/ADPCM/font, PE resources, icons, Linux install.sh, real TMR 1.0.0 Linux runtime `--frames 2`, real Windows PE template | `TMR_RUNTIME_DIR=... node tests/native-export.cjs` | ✅ PASS (15 tests) |
| 25 | Native export / Android | APK alignment, v2 signing, manifest, user icon required, deterministic signing | `node tests/native-android.cjs` | ✅ PASS (6 tests) |
| 26 | TSL / Native VM conformance | JavaScript generator vs native C VM bytecode output (23 programs + 2,000-expression fuzz) | `TMR_VM_BIN=../TMG-Runtime/build/tmr-vm node tests/tsl-conformance.cjs` | ✅ PASS (23 tests) |
| 27 | Installed TMG desktop smoke | Server health, `/api/languages` en/th, Thai strings, `/docs/sound.json`, TME API `hitbox`/`checkhit`, installed bundle has no `locales/` directory | `./scripts/test-all.sh` (port 8652) | ✅ PASS |

## Notes

- `scripts/test-all.sh` runs every suite above and prints a `[PASS] / [FAIL] / [SKIP]` line per system; it exits non-zero if any system fails.
- `tmr-vm` is the dev-only headless VM runner from the `TMG-Runtime` repository. It is not shipped in TMR release assets, so for conformance testing build it from source next to this repo:
  ```bash
  git clone https://github.com/TM-Forge/TMG-Runtime.git ../TMG-Runtime
  (cd ../TMG-Runtime && ./build.sh vm)   # produces build/tmr-vm (needs a C compiler)
  TMR_VM_BIN=../TMG-Runtime/build/tmr-vm node tests/tsl-conformance.cjs
  ```
  `scripts/test-all.sh` auto-detects `../TMG-Runtime/build/tmr-vm` when `TMR_VM_BIN` is not set.
- The conformance run caught and verified the fix for over-strict chained-comparison type inference in `TSL/src/strict.js`; all 120 strict tests + 23 VM conformance tests now pass.
- The empty `~/TM-Forge/TMG/locales/` directory was created by Chromium's `ui::PathProvider` (`ui/base/ui_base_paths.cc` sets `create_dir = true` for `DIR_LOCALES`). TMA now patches `create_dir = false` in the TMA-Linux runtime asset, ships no locale `.pak` files, and the installed smoke test asserts the folder is never created; APK signing keys use only Node.js `node:crypto` with configurable certificate details and two-step delete/recreate (alternatives are documented in `docs/NATIVE_EXPORT.md`).
- All systems are **tested and passing**; no failures or skips remain.
