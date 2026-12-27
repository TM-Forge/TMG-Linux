// Owner: Time And Time Studio
// Export a built TME game as a standalone Linux or Windows package using the
// TMA runtimes embedded in the TMG bundle at build time.

'use strict';

const fs = require('fs');
const path = require('path');
const { createZip } = require('./native/zip');
const { createTarGz } = require('./native/tar');
const { readProjectStudioName, readProjectTitle, shellQuote } = require('./native/studio');

const LINUX_RUNTIME_FILES = [
  'tma',
  'content_shell.pak',
  'icudtl.dat',
  'snapshot_blob.bin',
  'v8_context_snapshot.bin',
  'libvulkan.so.1',
];

const LINUX_RUNTIME_DIRS = [];
const WINDOWS_SKIP = new Set(['tma.exe', 'install.bat']);
const WINDOWS_RUNTIME_FILES = [
  'content_shell.pak',
  'icudtl.dat',
  'snapshot_blob.bin',
  'v8_context_snapshot.bin',
  'd3dcompiler_47.dll',
  'libEGL.dll',
  'libGLESv2.dll',
  'vk_swiftshader.dll',
  'vk_swiftshader_icd.json',
  'vulkan-1.dll',
];
const WINDOWS_RUNTIME_DIRS = ['locales'];

function sanitizeName(value) {
  const raw = String(value || '').trim();
  const cleaned = raw.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  return cleaned || 'game';
}

function slugFor(value) {
  return sanitizeName(value).toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'game';
}

function batchSafe(value) {
  return String(value).replace(/%/g, '%%');
}

function copyIfExists(source, destination) {
  if (!fs.existsSync(source)) return false;
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(source, destination, { recursive: true, force: true, preserveTimestamps: true });
  return true;
}

function linuxLauncherSource(slug) {
  return `'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = __dirname;
const GAME_DIR = path.join(ROOT, 'game');
const TMA_BIN = path.join(ROOT, 'tma');
const SLUG = ${JSON.stringify(slug)};
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.glsl': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

if (!fs.existsSync(TMA_BIN)) {
  console.error('TMA runtime missing: ' + TMA_BIN);
  process.exit(1);
}

const server = http.createServer((req, res) => {
  let pathname = '/index.html';
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  } catch (error) {
    res.writeHead(400); res.end('Bad Request'); return;
  }
  if (!pathname || pathname === '/') pathname = '/index.html';
  const target = path.resolve(GAME_DIR, '.' + pathname);
  if (target !== GAME_DIR && !target.startsWith(GAME_DIR + path.sep)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.stat(target, (error, stat) => {
    if (error || !stat.isFile()) {
      res.writeHead(404); res.end('Not Found'); return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(target).pipe(res);
  });
});

server.on('error', (error) => {
  console.error('Game server error: ' + error.message);
  process.exit(1);
});

server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  const url = 'http://127.0.0.1:' + port + '/';
  const child = spawn(TMA_BIN, [
    '--app-id', SLUG, '--size', '1280x720', '--open-url', url
  ], { stdio: 'inherit' });
  let done = false;
  const finish = (code) => {
    if (done) return;
    done = true;
    try { server.close(); } catch (error) {}
    process.exit(typeof code === 'number' ? code : 0);
  };
  child.on('error', (error) => {
    console.error('Could not start TMA: ' + error.message);
    finish(1);
  });
  child.on('exit', (code) => finish(code));
  process.on('SIGINT', () => { try { child.kill(); } catch (error) {} finish(0); });
  process.on('SIGTERM', () => { try { child.kill(); } catch (error) {} finish(0); });
});
`;
}

function windowsLauncherSource(slug, exeName, studioName = readProjectStudioName('.'), displayName = exeName.replace(/\.exe$/i, '')) {
  const ps = `$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$gameDir = [IO.Path]::GetFullPath((Join-Path $root 'game'))
$exe = Join-Path $root ${JSON.stringify(exeName)}
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
$listener.Start()
$port = $listener.LocalEndpoint.Port
$url = "http://127.0.0.1:$port/"
$proc = $null
try {
  $proc = Start-Process -FilePath $exe -ArgumentList @('--app-id', '${slug}', '--size', '1280x720', '--open-url', $url) -PassThru
  while (-not $proc.HasExited) {
    if (-not $listener.Pending()) {
      Start-Sleep -Milliseconds 30
      continue
    }
    $client = $listener.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      $stream.ReadTimeout = 5000
      $reader = [System.IO.StreamReader]::new($stream, [System.Text.Encoding]::ASCII, $false, 4096, $true)
      $requestLine = $reader.ReadLine()
      while ($true) {
        $header = $reader.ReadLine()
        if ([string]::IsNullOrEmpty($header)) { break }
      }
      $parts = $requestLine.Split(' ')
      if ($parts.Length -lt 2) { continue }
      $rel = $parts[1]
      $q = $rel.IndexOf('?')
      if ($q -ge 0) { $rel = $rel.Substring(0, $q) }
      $rel = [Uri]::UnescapeDataString($rel)
      if ([string]::IsNullOrEmpty($rel) -or $rel -eq '/') { $rel = '/index.html' }
      $target = [IO.Path]::GetFullPath((Join-Path $gameDir $rel.TrimStart('/')))
      $status = '200 OK'
      $mime = 'application/octet-stream'
      $body = $null
      if (($target -ne $gameDir) -and (-not $target.StartsWith($gameDir + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase))) {
        $status = '403 Forbidden'
      } elseif (-not (Test-Path -LiteralPath $target -PathType Leaf)) {
        $status = '404 Not Found'
      } else {
        $ext = [IO.Path]::GetExtension($target).ToLowerInvariant()
        $mime = switch ($ext) {
          '.html' { 'text/html; charset=utf-8' }
          '.css' { 'text/css; charset=utf-8' }
          '.js' { 'text/javascript; charset=utf-8' }
          '.mjs' { 'text/javascript; charset=utf-8' }
          '.json' { 'application/json; charset=utf-8' }
          '.png' { 'image/png' }
          '.jpg' { 'image/jpeg' }
          '.jpeg' { 'image/jpeg' }
          '.gif' { 'image/gif' }
          '.svg' { 'image/svg+xml' }
          '.ico' { 'image/x-icon' }
          '.webp' { 'image/webp' }
          '.bmp' { 'image/bmp' }
          '.woff' { 'font/woff' }
          '.woff2' { 'font/woff2' }
          '.ttf' { 'font/ttf' }
          '.wav' { 'audio/wav' }
          '.mp3' { 'audio/mpeg' }
          '.ogg' { 'audio/ogg' }
          '.glsl' { 'text/plain; charset=utf-8' }
          '.txt' { 'text/plain; charset=utf-8' }
          default { 'application/octet-stream' }
        }
        $body = [IO.File]::ReadAllBytes($target)
      }
      if ($null -eq $body) { $body = [byte[]]@() }
      $head = "HTTP/1.1 $status\`r\`nContent-Type: $mime\`r\`nContent-Length: $($body.Length)\`r\`nCache-Control: no-cache\`r\`nConnection: close\`r\`n\`r\`n";
      $headBytes = [System.Text.Encoding]::ASCII.GetBytes($head)
      $stream.Write($headBytes, 0, $headBytes.Length)
      if ($body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
      $stream.Flush()
    } catch {
    } finally {
      $client.Close()
    }
  }
} finally {
  try { if ($proc -and -not $proc.HasExited) { $proc.WaitForExit() } } catch {}
  try { $listener.Stop() } catch {}
}
`;
  const runner = `@echo off\r\nsetlocal\r\ncd /d "%~dp0"\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0launch.ps1"\r\nexit /b %errorlevel%\r\n`;
  const installer = `@echo off\r\nsetlocal EnableExtensions\r\nset "SRC_DIR=%~dp0"\r\nif "%SRC_DIR:~-1%"=="\\" set "SRC_DIR=%SRC_DIR:~0,-1%"\r\nset "ROOT=%USERPROFILE%\\${batchSafe(studioName)}"\r\nif defined TMFORGE_GAMES_ROOT set "ROOT=%TMFORGE_GAMES_ROOT%"\r\nset "DEST=%ROOT%\\${batchSafe(displayName)}"\r\nif not exist "%SRC_DIR%\\${exeName}" (\r\n  echo install: ${exeName} not found\r\n  exit /b 1\r\n)\r\nif /I "%SRC_DIR%"=="%DEST%" exit /b 0\r\nif not exist "%ROOT%" mkdir "%ROOT%" >nul 2>nul\r\nif exist "%DEST%" rmdir /s /q "%DEST%"\r\nxcopy "%SRC_DIR%\\*" "%DEST%\\" /e /i /h /y /q >nul\r\nif errorlevel 1 exit /b 1\r\necho Installed ${batchSafe(displayName)} to: %DEST%\r\nexit /b 0\r\n`;
  return { ps, runner, installer };
}
function createArchive(exportRoot, folderName, platform) {
  try {
    if (platform === 'linux') {
      const archive = path.join(exportRoot, folderName + '.tar.gz');
      fs.rmSync(archive, { force: true });
      return createTarGz(path.join(exportRoot, folderName), archive, folderName);
    }
    const archive = path.join(exportRoot, folderName + '.zip');
    fs.rmSync(archive, { force: true });
    return createZip(path.join(exportRoot, folderName), archive, folderName);
  } catch (error) {
    return null;
  }
}

function exportGame(projectPath, platform, options = {}) {
  if (!projectPath) throw new Error('Project path is required.');
  if (platform !== 'linux' && platform !== 'windows' && platform !== 'web') {
    throw new Error('Unsupported export platform: ' + platform);
  }
  const project = path.resolve(projectPath);
  const distDir = path.join(project, 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('Build output is missing. Run Build before exporting.');
  }

  const root = options.root ? path.resolve(options.root) : path.resolve(__dirname, '..');
  const name = sanitizeName(options.name || readProjectTitle(project) || path.basename(project));
  const slug = slugFor(options.appId || name);
  const folderName = name + '-' + platform;
  const exportRoot = options.exportRoot
    ? path.resolve(options.exportRoot)
    : path.join(project, 'exports');
  fs.mkdirSync(exportRoot, { recursive: true });
  const outDir = path.join(exportRoot, folderName);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const studioName = readProjectStudioName(project);

  const log = typeof options.onLog === 'function' ? options.onLog : () => {};
  if (platform === 'web') {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
    fs.cpSync(distDir, outDir, { recursive: true, force: true });
    log('Copied static web build into ' + outDir);
    const archive = createArchive(exportRoot, folderName, 'web');
    log('Exported web package');
    return {
      platform: 'web',
      name,
      slug,
      directory: outDir,
      archive: archive || null,
      executable: null,
    };
  }
  const gameDir = path.join(outDir, 'game');
  fs.cpSync(distDir, gameDir, { recursive: true, force: true });
  log('Copied built game files');

  let executable;
  if (platform === 'linux') {
    let runtime;
    if (options.linuxRuntime) runtime = path.resolve(options.linuxRuntime);
    else if (fs.existsSync(path.join(root, 'tma'))) runtime = root;
    else if (fs.existsSync(path.join(root, 'tma-linux', 'tma'))) runtime = path.join(root, 'tma-linux');
    else runtime = root;
    const tma = path.join(runtime, 'tma');
    if (!fs.existsSync(tma)) {
      throw new Error('TMA Linux runtime is missing from this TMG build: ' + tma);
    }
    for (const file of LINUX_RUNTIME_FILES) {
      copyIfExists(path.join(runtime, file), path.join(outDir, file));
    }
    for (const dir of LINUX_RUNTIME_DIRS) {
      copyIfExists(path.join(runtime, dir), path.join(outDir, dir));
    }
    fs.chmodSync(path.join(outDir, 'tma'), 0o755);
    let bundledNode = null;
    for (const candidate of [path.join(runtime, 'node'), path.join(root, 'node'), path.join(root, 'node-linux')]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) { bundledNode = candidate; break; }
    }
    if (bundledNode) {
      fs.copyFileSync(bundledNode, path.join(outDir, 'node'));
      try { fs.chmodSync(path.join(outDir, 'node'), 0o755); } catch { /* Windows has no POSIX mode */ }
    }
    fs.writeFileSync(path.join(outDir, 'launch.cjs'), linuxLauncherSource(slug));
    fs.chmodSync(path.join(outDir, 'launch.cjs'), 0o644);
    const runner = `#!/usr/bin/env bash\nset -euo pipefail\nHERE="$(cd -- "$(dirname -- "\${BASH_SOURCE[0]}")" && pwd)"\nNODE="$HERE/node"\nif [[ ! -x "$NODE" ]]; then NODE="$(command -v node || true)"; fi\nif [[ -z "$NODE" || ! -x "$NODE" ]]; then echo "Node runtime not found" >&2; exit 1; fi\nexec "$NODE" "$HERE/launch.cjs" "$@"\n`;
    fs.writeFileSync(path.join(outDir, 'run.sh'), runner);
    fs.chmodSync(path.join(outDir, 'run.sh'), 0o755);
    const install = `#!/usr/bin/env bash\nset -euo pipefail\nAPP_NAME=${shellQuote(name)}\nSTUDIO_NAME=${shellQuote(studioName)}\nSRC_DIR="$(cd -- "$(dirname -- "\${BASH_SOURCE[0]}")" && pwd)"\nROOT="\${TMFORGE_GAMES_ROOT:-$HOME/$STUDIO_NAME}"\nDEST="$ROOT/$APP_NAME"\nmkdir -p -- "$ROOT"\nrm -rf -- "$DEST"\ncp -a -- "$SRC_DIR/." "$DEST/"\nprintf 'ติดตั้ง %s แล้วที่: %s\\n' "$APP_NAME" "$DEST"\nprintf 'รันได้ด้วย: %s\\n' "$DEST/run.sh"\n`;
    fs.writeFileSync(path.join(outDir, 'install.sh'), install);
    fs.chmodSync(path.join(outDir, 'install.sh'), 0o755);
    executable = path.join(outDir, 'tma');
    log('Embedded TMA-Linux runtime' + (bundledNode ? ' and Node runtime' : ''));
  } else {
    let runtime;
    let rootAllowlist = false;
    if (options.windowsRuntime) {
      runtime = path.resolve(options.windowsRuntime);
    } else if (fs.existsSync(path.join(root, 'tma-windows', 'tma.exe'))) {
      runtime = path.join(root, 'tma-windows');
    } else if (fs.existsSync(path.join(root, 'tma.exe'))) {
      runtime = root;
      rootAllowlist = true;
    } else {
      runtime = path.join(root, 'tma-windows');
    }
    const tmaExe = path.join(runtime, 'tma.exe');
    if (!fs.existsSync(tmaExe)) {
      throw new Error('TMA Windows runtime is missing from this TMG build: ' + tmaExe);
    }
    if (rootAllowlist) {
      for (const file of WINDOWS_RUNTIME_FILES) {
        copyIfExists(path.join(runtime, file), path.join(outDir, file));
      }
      for (const dir of WINDOWS_RUNTIME_DIRS) {
        copyIfExists(path.join(runtime, dir), path.join(outDir, dir));
      }
    } else {
      for (const entry of fs.readdirSync(runtime, { withFileTypes: true })) {
        if (WINDOWS_SKIP.has(entry.name)) continue;
        copyIfExists(path.join(runtime, entry.name), path.join(outDir, entry.name));
      }
    }
    const exeName = name + '.exe';
    fs.copyFileSync(tmaExe, path.join(outDir, exeName));
    const launchers = windowsLauncherSource(slug, exeName, studioName, name);
    fs.writeFileSync(path.join(outDir, 'launch.ps1'), launchers.ps);
    fs.writeFileSync(path.join(outDir, 'run.bat'), launchers.runner);
    fs.writeFileSync(path.join(outDir, 'install.bat'), launchers.installer);
    executable = path.join(outDir, exeName);
    log('Embedded TMA-Windows runtime');
  }

  const archive = createArchive(exportRoot, folderName, platform);
  log('Exported ' + platform + ' package');
  return {
    platform,
    name,
    slug,
    directory: outDir,
    archive: archive || null,
    executable,
  };
}

module.exports = { exportGame, sanitizeName, slugFor };
