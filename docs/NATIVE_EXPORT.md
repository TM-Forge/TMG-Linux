# Native Export (TMR)

TMG can export a TSL project as a single native executable (Linux Wayland,
Windows) or an Android APK. Native games run on the **TMR** runtime
(GPL-3.0-or-later, https://github.com/TM-Forge/TMG-Runtime) and contain the
compiled `game.tslb` bytecode plus PNG/WAV/font assets in one `game.tmpk` pack.

## Workflow

1. Write the project using only `.tsl`, `.png` and `.wav` files (embedded
   TME/TSL are always used; legacy `.html/.css/.js`, `TME/` and `TSL/` are
   skipped with warnings and never deleted).
2. Put an app icon named `icon.png` in the project root. It is detected
   automatically and converted for every native export: Android mipmap
   densities `mdpi`/`hdpi`/`xhdpi`/`xxhdpi`/`xxxhdpi` at 48/72/96/144/192 px,
   Windows PE icon resources at 16/32/48/256 px (plus window icon), and Linux
   Wayland `xdg-toplevel-icon-v1` ARGB buffers at 16/24/32/48/64/96/128/256 px.
   A different PNG can be selected with `native.icon` in `.tmeconfig`; an
   explicit empty `native.icon` disables the root icon for Windows/Linux. All
   of these fields can be edited in **File → Project Settings**.
   **Android export requires an icon** and fails with an error when neither a
   root `icon.png` nor `native.icon` is configured; the TMR Android template
   ships no default launcher icons.

   Configure optional native settings in `.tmeconfig`:

```json
{
  "exclude": [],
  "native": {
    "title": "My Game",
    "studioName": "Time And Time Studio",
    "appId": "com.example.mygame",
    "versionName": "1.0.0",
    "versionCode": 1,
    "icon": "icon.png",
    "width": 1280,
    "height": 720,
    "orientation": "landscape"
  }
}
```

3. Select **Export → Export Windows (Native .exe)**, **Export Linux (Wayland
   Native)** or **Export Android (Native .apk)**. The API route is
   `POST /api/export-native` with `{ project, platform }`.

Outputs go to separate folders so the TMA exports (`exports/<name>-linux`,
`-windows`) stay untouched:

- `exports/<name>-linux-native/<name>` — single executable (chmod 755)
- `exports/<name>-linux-native/install.sh` — installs the game to
  `~/<Studio Name>/<name>` (Studio Name from Project Settings / `native.studioName`,
  default `Time And Time Studio`) and writes
  `~/.local/share/applications/<appId>.desktop` (plus an icon in
  `~/.local/share/icons/hicolor/256x256/apps/`) so it appears in the Super /
  application menu; `icon.png` is included when an app icon is configured
- `exports/<name>-windows-native/<name>.exe` — runnable GUI PE executable (no
  console window); `vulkan-1.dll`, `vk_swiftshader.dll` and
  `vk_swiftshader_icd.json` are copied beside it. The runtime uses the system
  Vulkan GPU driver when an ICD is installed and automatically falls back to
  the bundled SwiftShader Vulkan runtime when no system ICD exists, so the game
  opens offline on machines without GPU drivers (including VMs).
- `exports/<name>-linux-native/<name>-setup` — TMR-based setup installer
  whose UI is drawn with TME (`setup.tsl`, packed into the TMR setup runtime)
  and has a TMA-style custom top bar (centered minimize/maximize/close
  buttons, draggable title strip, client-side decoration on Wayland). It
  embeds the game executable and `icon.png`, installs to
  `~/<Studio Name>/<name>`, creates the application-menu `.desktop` entry and
  optional Desktop shortcut, and supports
  `[--silent] [--no-shortcuts] [--dir=<dir>]` for automated tests.
- `exports/<name>-windows-native/<name>-setup.exe` — TMR-based setup installer
  drawn with TME/TSL (`setup.tsl`, bundled in `tmr-windows-setup.exe`) with
  the same TMA-style custom top bar and window controls, embedded game icon,
  title/version header, folder picker, Desktop / Start Menu shortcut options,
  progress bar, completion screen with Launch/Open Folder buttons and Finish
  (`installs to %USERPROFILE%\<Studio Name>\<name>`; supports
  `/S [/no-shortcuts] [/D=<dir>]` for automated tests). The setup runtime uses
  the same Vulkan renderer as TMR, so keep the bundled Vulkan files beside the
  setup executable when moving it to another folder.
- `exports/<name>-android-native/<name>.apk` — signed APK

The existing TMA Windows/Linux exports and Export HTML remain available.

## Requirements on the export machine

- TMG build with Python 3, `uharfbuzz` and `freetype-py`
  (`tools/requirements.txt`) to bake the Kanit PNG font atlas
  (`tools/bake_font.py`). `pack.sh` runs it before bundling and stops on error.
- Native runtime templates fetched from the pinned TMR release:
  `scripts/fetch_tmr.sh` downloads assets for `RUNTIME_VERSION` into
  `runtimes/<version>/` and verifies their `.sha256` files. This includes
  `tmr-linux`, `tmr-linux-setup`, `tmr-windows.exe`,
  `tmr-windows-setup.exe` and `tmr-android-template.apk`. `pack.sh` bundles
  `runtimes/` into the app; if fetching fails it warns and keeps packing the
  editor (native export then reports the missing templates).
- For local development, point `TMR_RUNTIME_DIR` at a folder containing
  `tmr-linux`, `tmr-linux-setup`, `tmr-windows.exe`,
  `tmr-windows-setup.exe` and `tmr-android-template.apk` (for example a local
  TMR build output).

The player machine does not need Python or Node: Linux needs a Wayland session,
`libvulkan.so.1`, `libwayland-client.so.0`, `libxkbcommon.so.0` and
`libasound.so.2`; X11/XWayland is not supported. Windows needs Vulkan.
Android requires API 26+ and a Vulkan-capable device.

## Validation and packing

- The whole project is checked by `TSL/src/strict.js` before export; any error
  aborts export with file/line/column and a hint. Valid programs compile to
  identical JavaScript for preview and to TSLB bytecode for native.
- Assets: PNGs are decoded in Node (all PNG color types, bit depths 1/2/4/8/16
  and Adam7 interlace, `node:zlib`) to RGBA8 and LZ-compressed. WAVs (PCM
  8/16/24/32-bit and 32-bit float, mono/stereo, any sample rate) are parsed in
  Node, converted to 16-bit PCM and IMA ADPCM compressed; the runtime mixer
  resamples to 48 kHz. No external `tar`/`zip`/tool is called.
- The pack also contains the baked Kanit font atlas and layout table, plus the
  TSLB entry. The runtime executable gets the pack and a 24-byte
  `TMRPK1\0\0` footer appended. A root `icon.png` (or `native.icon`) is packed
  as the runtime icon; Windows exports add a PE `.rsrc` section with
  `VS_VERSION_INFO` (title/version) and the launcher icon resource, and build
  `<name>-setup.exe` from the `tmr-windows-setup.exe` runtime by appending
  the game executable, the embedded setup UI pack offsets, an optional 64×64
  raw RGBA icon (for the TME installer UI), a config block and a 48-byte
  `TMRSU001` footer. Linux `<name>-setup` is built the same way from
  `tmr-linux-setup`. The setup UI itself is `setup/setup.tsl` in TMG-Runtime
  (compiled into the embedded setup pack) and runs on the TMR runtime.
  Android exports require a project icon, patch the binary AXML manifest,
  inject the user's `res/mipmap-*/ic_launcher.png` entries (the template has
  no bundled default icon), and align `.so` files to 16 KB.
- Sound Tool microphone capture uses the local Node server with PipeWire/PulseAudio
  (`pactl`/`parec`, 48 kHz mono s16le), matching TMS; it does not rely on the TMA
  content shell's microphone permission.
- Sound Tool work files in `sound/` (raw clips and `.tmsong`) are kept in the
  project but excluded from `dist/` and the native pack.

## Text and input

- `text(str, x, y, size, color)` and `textWidth(str, size)` use the baked Kanit
  PNG atlas. Thai clusters and ASCII kerning come from HarfBuzz at bake time;
  unsupported characters draw an outline box and warn once. Constant strings
  with unsupported characters are rejected by the strict validator.
- Linux keyboard input uses xkbcommon with the full Key Map; non-ASCII layouts
  also map physical keys so `key("a")` works on a Thai keymap. Windows and
  Android use the platform keyboard layout plus physical scan/keycode
  fallbacks. Mouse supports 0/1/2 buttons and touch supports four fingers.

## Android signing

To create an APK signing key:

1. Open the project and choose **File → Project Settings**.
2. In **Native export (TMR)** set **App ID** (for example
   `com.example.mygame`), then under **Android signing key (APK)** fill the
   certificate fields you want (Common Name, Organization, Country,
   validity, etc.). Only the App ID is required. The RSA key size is a TMG
   build setting (`ANDROID_RSA_BITS` in `build-settings.conf`, default 2048).
3. Click **Create / verify signing key**. TMG generates an RSA private key and
   a self-signed X.509 certificate with Node.js `node:crypto` (no Java,
   `keytool` or `apksigner` needed) and stores them in `~/.tmg-studio/keys/`
   (or `TMR_ANDROID_KEY_DIR` if set).
4. Export **Android (Native .apk)**. Export reuses that key for every build
   with the same App ID so future APKs update the same installed app.
5. Back up the key folder. If the key is lost you cannot sign an update for an
   already-installed app; use **Delete signing key** (two-step confirmation)
   and **Create / verify signing key** to replace it when intentionally
   rotating keys.

The same dialog can inspect/delete/recreate the signing key before exporting:

- **Configurable certificate details:** Common Name (CN), Organization (O),
  Organizational Unit (OU), Locality/City (L), State/Province (ST), Country
  code (C, 2 letters), Email and validity in days (1–36500, default 3650).
  Leave Common Name empty to use `TMR <App ID>`. The RSA key size for new
  keys is set when building TMG with `ANDROID_RSA_BITS=2048|3072|4096` in
  `build-settings.conf` (default `2048`); the certificate serial number is
  generated automatically as a random 16-byte positive integer. All subject
  values and validity are validated and written into the generated
  self-signed X.509 certificate; the dialog displays the resulting subject,
  key size, validity, dates and SHA-256 fingerprint.
- **Create / verify signing key** generates the key + certificate when missing
  for the project's App ID under `~/.tmg-studio/keys/` (override the folder
  with `TMR_ANDROID_KEY_DIR`) and reuses the existing key otherwise (delete it
  first to regenerate with different details).
- **Delete signing key** asks for a second confirming click, then removes the
  private key, PEM certificate and DER certificate so **Create** can generate
  a fresh key with the current form values.
- Files: `<appId>.key.pem` (PKCS#8 private key, mode 0600),
  `<appId>.cert.pem` (X.509 PEM) and `<appId>.cert.der` (DER certificate).
  To import an existing key, place those files there before exporting.
- **Back up this folder**: losing the key prevents updating an installed app.
- API: `GET /api/native/android-key?project=…[&appId=…]`,
  `POST /api/native/android-key` with
  `{ "project": "…", "appId": "…", "details": { "commonName": "…",
  "organizationName": "…", "organizationalUnit": "…", "localityName": "…",
  "stateOrProvinceName": "…", "countryName": "TH", "emailAddress": "…",
  "validityDays": 3650 } }`, and
  `DELETE /api/native/android-key` with `{ "project": "…", "appId": "…" }`.
- APKs are aligned (16 KB for `.so`) and signed with APK Signature Scheme v2
  purely with Node.js `node:crypto` and a small DER writer.

### Why no Java runtime is bundled

Android's usual tooling (`keytool` + `apksigner`) needs a JVM, so the options
were:

1. **Pure Node.js `node:crypto` (chosen).** Key generation, self-signed X.509
   certificate encoding and APK v2 signing are implemented directly in
   `server/native/apksign.js` (with `server/native/zip.js` alignment). No Java,
   `keytool` or `apksigner` is required on the developer or user machine, and
   the bundle does not grow by a JRE.
2. Bundle a trimmed JRE via `jlink` and shell out to `keytool`/`apksigner` —
   rejected: adds roughly 40–60 MB per platform, needs a Java toolchain in CI
   and per-architecture runtime images, and ties APK signing to external
   processes.
3. Require system-installed `keytool`/`apksigner` (or `apksigner.jar`) —
   rejected: not installed by default on most Linux systems, version behaviour
   varies, and export would fail on machines without a JDK.
4. Use an existing keystore tool such as `openssl`/PKCS#12 import — still an
   external binary; the current import path (drop PEM key + certificate into
   the key folder) covers migrating an existing key without a runtime
   dependency.

## Runtime features

- One instanced-quad Vulkan pipeline with UNORM swapchain, FIFO present and
  web-matching alpha blending; font atlas uses linear sampling while game
  textures stay nearest.
- Fixed timestep loop (0.25 s accumulator clamp) calling `update(dt)` and
  `draw()` each step and presenting the last step.
- WAV/ADPCM mixer with `audio.play/stop/pause/resume` and volume/mute
  properties (ALSA on Linux, AAudio on Android, silent fallback on Windows).
- Coroutine `wait()`/`task` scheduler and pthread-backed `createThread`,
  `send`, `listThreads`, `stopThread` with isolated VM heaps and JSON-copied
  messages. Handlers cannot capture outer variables (strict error).
- `tmr-linux --pack game.tmpk --frames N --profile` and
  `tmr-windows.exe --profile` support local smoke tests and the profiler hook.
- Setup/installer runtime: `tmr-linux-setup` and `tmr-windows-setup.exe` run
  the embedded TME/TSL `setup` pack with a TMA-style top bar, folder picker,
  shortcut creation, incremental install progress, launch/open-folder and
  silent mode. The same runtime installs TMS/TML/TMG application bundles
  (`mode=bundle`) from their extracted folder in addition to embedded game
  payloads (`mode=game`).
