# TMG-Linux — Time Mini Game Studio

Browser-based game IDE for the TSL language and TME engine.

## Overview

TMG combines a Node.js project server with a web editor and desktop shell. It provides code editing, live preview/hot reload, project management, pixel/map/tileset tools, profiling and Spotify controls. Its window is opened by the shared TMA runtime fetched from the TMA-Linux release.

## Features

- TSL editor with syntax highlighting, autocomplete and diagnostics.
- TME game runtime with real-time preview and hot reload.
- Project create/open/settings, file explorer and bundled TME/TSL templates.
- Pixel editor, tile map and tileset tools.
- Performance profiler (FPS, CPU, RAM, GPU, per-function breakdown).
- Spotify controls and embedded player.
- Shared TMA UI shell and optional Widevine sidecar.
- Runs on localhost port `8652` (`TMG_PORT`).

## Requirements

- Linux with a Wayland session.
- Node.js 18.17 or newer.
- GitHub Actions runner for builds or the TMA-Linux release asset for local `./build.sh`.

## Run

```bash
./run-tmg.sh
```

The launcher starts the Node server, waits for `/api/health`, then opens the shared TMA window with `--app-id TMG --open-url`.

## Build on GitHub

The GitHub Actions workflow installs Node.js, fetches the latest TMA-Linux release asset automatically, packages the TMG app around it, and publishes a release. No Chromium build runs in this repository.

- Repository: `https://github.com/TMOS-Ecosystem/TMG-Linux`
- Workflow: `.github/workflows/build-release.yml`
- Trigger: `workflow_dispatch` or a `v*` tag push.
- Output asset: `tmg-linux-<version>.tar.gz` (+ `.sha256`).

Local equivalent: `./build.sh` fetches TMA from the TMA-Linux release when no staged TMA binary is present.

## Release assets

`tmg-linux-<version>.tar.gz` contains the runnable `tmg-<version>/` bundle with TMA runtime, `server/`, `public/`, `tool/`, `TME/`, `TSL/`, launcher and desktop metadata.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `TMG_PORT` | `8652` | HTTP port for the TMG server. |
| `TMG_HOME` | `~/.tmg-studio` | Persistent TMG data root. |
| `TMA_BIN` | fetched release | Override the shared TMA binary path. |
| `TMA_RELEASE_TAG` | `latest` | TMA-Linux release tag to fetch. |

## Related repositories

- [TMA-Linux](https://github.com/TMOS-Ecosystem/TMA-Linux)
- [TMB-Linux](https://github.com/TMOS-Ecosystem/TMB-Linux)
- [TML-Linux](https://github.com/TMOS-Ecosystem/TML-Linux)
- [TMS-Linux](https://github.com/TMOS-Ecosystem/TMS-Linux)
- [TMSystem](https://github.com/TMOS-Ecosystem/TMSystem)

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
