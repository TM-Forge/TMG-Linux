'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { exportGame } = require('../server/game-export');

const HAS_BASH = spawnSync('bash', ['--version'], { stdio: 'ignore' }).status === 0;

function mkRuntime(root) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'tma'), '#!/bin/sh\necho tma\n');
  fs.chmodSync(path.join(root, 'tma'), 0o755);
  fs.writeFileSync(path.join(root, 'node'), '#!/bin/sh\necho node\n');
  fs.chmodSync(path.join(root, 'node'), 0o755);
  for (const file of ['content_shell.pak', 'icudtl.dat', 'snapshot_blob.bin', 'v8_context_snapshot.bin', 'libvulkan.so.1']) {
    fs.writeFileSync(path.join(root, file), file);
  }
  const win = path.join(root, 'tma-windows');
  fs.mkdirSync(win, { recursive: true });
  fs.writeFileSync(path.join(win, 'tma.exe'), 'fake-pe');
  fs.writeFileSync(path.join(win, 'content_shell.pak'), 'pak');
  fs.writeFileSync(path.join(win, 'icudtl.dat'), 'icu');
  fs.writeFileSync(path.join(win, 'install.bat'), 'old installer');
  fs.mkdirSync(path.join(win, 'locales'));
  fs.writeFileSync(path.join(win, 'locales/en-US.pak'), 'locale');
}

function mkProject(base, name) {
  const project = path.join(base, name);
  fs.mkdirSync(path.join(project, 'dist/assets'), { recursive: true });
  fs.writeFileSync(path.join(project, 'dist/index.html'), '<canvas id="game"></canvas><script type="module" src="./temf.js" data-game="./game.wasm"></script>');
  fs.writeFileSync(path.join(project, 'dist/game.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
  fs.writeFileSync(path.join(project, 'dist/temf.js'), '/* TME WebAssembly host */');
  fs.writeFileSync(path.join(project, 'dist/style.css'), 'body{margin:0}');
  fs.writeFileSync(path.join(project, 'dist/assets/hero.png'), 'png');
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ native: { studioName: 'Studio Name' } }));
  return project;
}

test('exports a Linux game with embedded TMA-Linux and Node runtime', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-export-linux-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const runtime = path.join(base, 'runtime');
  mkRuntime(runtime);
  const project = mkProject(base, 'Sky Run');

  const first = exportGame(project, 'linux', { root: runtime, linuxRuntime: runtime });
  assert.equal(first.platform, 'linux');
  assert.equal(first.name, 'Sky-Run');
  assert.equal(first.slug, 'sky-run');
  assert.equal(path.basename(first.directory), 'Sky-Run-linux');
  assert.equal(path.basename(first.archive), 'Sky-Run-linux.tar.gz');
  assert.ok(fs.existsSync(path.join(first.directory, 'tma')));
  assert.ok(fs.existsSync(path.join(first.directory, 'node')));
  assert.ok(fs.existsSync(path.join(first.directory, 'content_shell.pak')));
  assert.ok(fs.existsSync(path.join(first.directory, 'launch.cjs')));
  assert.ok(fs.existsSync(path.join(first.directory, 'run.sh')));
  assert.ok(fs.existsSync(path.join(first.directory, 'install.sh')));
  assert.ok(fs.existsSync(path.join(first.directory, 'game/index.html')));
  assert.ok(fs.existsSync(path.join(first.directory, 'game/assets/hero.png')));
  assert.ok(fs.existsSync(first.archive));
  assert.equal(spawnSync(process.execPath, ['--check', path.join(first.directory, 'launch.cjs')]).status, 0);
  if (HAS_BASH) {
    assert.equal(spawnSync('bash', ['-n', path.join(first.directory, 'run.sh')]).status, 0);
    assert.equal(spawnSync('bash', ['-n', path.join(first.directory, 'install.sh')]).status, 0);
  }
  const runner = fs.readFileSync(path.join(first.directory, 'run.sh'), 'utf8');
  assert.match(runner, /\$HERE\/node/);
  const install = fs.readFileSync(path.join(first.directory, 'install.sh'), 'utf8');
  assert.match(install, /STUDIO_NAME='Studio Name'/);
  assert.match(install, /TMFORGE_GAMES_ROOT/);
  assert.match(install, /\$HOME\/\$STUDIO_NAME/);
  const launch = fs.readFileSync(path.join(first.directory, 'launch.cjs'), 'utf8');
  assert.match(launch, /--open-url/);
  assert.match(launch, /--app-id/);
  assert.match(launch, /--size/);
  assert.match(launch, /sky-run/);

  fs.writeFileSync(path.join(first.directory, 'game/stale.txt'), 'old');
  fs.writeFileSync(path.join(project, 'dist/game.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 9]));
  const second = exportGame(project, 'linux', { root: runtime, linuxRuntime: runtime });
  assert.equal(fs.existsSync(path.join(second.directory, 'game/stale.txt')), false);
  assert.deepEqual(fs.readFileSync(path.join(second.directory, 'game/game.wasm')), Buffer.from([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 9]));
  assert.ok(fs.existsSync(path.join(second.directory, 'game/temf.js')));
});

test('exports Linux from a TMG-Windows bundle with tma-linux/ and node-linux', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-export-linux-sub-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const bundle = path.join(base, 'bundle');
  const linux = path.join(bundle, 'tma-linux');
  fs.mkdirSync(linux, { recursive: true });
  fs.writeFileSync(path.join(linux, 'tma'), '#!/bin/sh\necho tma\n');
  for (const file of ['content_shell.pak', 'icudtl.dat', 'snapshot_blob.bin', 'v8_context_snapshot.bin', 'libvulkan.so.1']) {
    fs.writeFileSync(path.join(linux, file), file);
  }
  fs.writeFileSync(path.join(bundle, 'node-linux'), '#!/bin/sh\necho node-linux\n');
  const project = mkProject(base, 'Sub Run');
  const result = exportGame(project, 'linux', { root: bundle });
  assert.ok(fs.existsSync(path.join(result.directory, 'tma')));
  assert.ok(fs.existsSync(path.join(result.directory, 'node')));
  assert.match(fs.readFileSync(path.join(result.directory, 'run.sh'), 'utf8'), /\$HERE\/node/);
});

test('exports a Windows game with renamed TMA .exe and Windows launch/install scripts', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-export-windows-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const runtime = path.join(base, 'runtime');
  mkRuntime(runtime);
  const project = mkProject(base, 'space game');

  const result = exportGame(project, 'windows', { root: runtime, windowsRuntime: path.join(runtime, 'tma-windows') });
  assert.equal(result.platform, 'windows');
  assert.equal(result.name, 'space-game');
  assert.equal(path.basename(result.directory), 'space-game-windows');
  assert.equal(path.basename(result.archive), 'space-game-windows.zip');
  assert.ok(fs.existsSync(path.join(result.directory, 'space-game.exe')));
  assert.equal(fs.existsSync(path.join(result.directory, 'tma.exe')), false);
  assert.equal(fs.existsSync(path.join(result.directory, 'install.bat')), true);
  assert.equal(fs.existsSync(path.join(result.directory, 'run.bat')), true);
  assert.ok(fs.existsSync(path.join(result.directory, 'launch.ps1')));
  assert.ok(fs.existsSync(path.join(result.directory, 'game/index.html')));
  assert.ok(fs.existsSync(path.join(result.directory, 'locales/en-US.pak')));
  const bat = fs.readFileSync(path.join(result.directory, 'run.bat'), 'utf8');
  assert.match(bat, /launch\.ps1/);
  const ps1 = fs.readFileSync(path.join(result.directory, 'launch.ps1'), 'utf8');
  assert.ok(ps1.includes('`r`n'), 'PowerShell HTTP headers use backtick CRLF escapes');
  assert.equal(ps1.includes('\\r\\n'), false, 'PowerShell must not contain literal backslash-r escapes');
  assert.match(ps1, /--open-url/);
  assert.match(ps1, /--app-id/);
  assert.match(ps1, /--size/);
  assert.match(ps1, /space-game\.exe/);
  assert.match(ps1, /space-game/);
  const install = fs.readFileSync(path.join(result.directory, 'install.bat'), 'utf8');
  assert.match(install, /Studio Name/);
  assert.match(install, /TMFORGE_GAMES_ROOT/);
  assert.match(install, /space-game/);
  if (result.archive) assert.ok(fs.existsSync(result.archive));
});

test('Windows export defaults to tma-windows/ beside the bundle root', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-export-win-sub-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const runtime = path.join(base, 'runtime');
  mkRuntime(runtime);
  const project = mkProject(base, 'sub game');
  const result = exportGame(project, 'windows', { root: runtime });
  assert.ok(fs.existsSync(path.join(result.directory, 'sub-game.exe')));
  assert.ok(fs.existsSync(path.join(result.directory, 'content_shell.pak')));
  assert.ok(fs.existsSync(path.join(result.directory, 'locales/en-US.pak')));
});

test('bundle root fallback uses explicit Windows runtime files only', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-export-root-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'bundle');
  fs.mkdirSync(path.join(root, 'server'), { recursive: true });
  fs.mkdirSync(path.join(root, 'public'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tma.exe'), 'fake-pe');
  fs.writeFileSync(path.join(root, 'content_shell.pak'), 'pak');
  fs.writeFileSync(path.join(root, 'icudtl.dat'), 'icu');
  fs.writeFileSync(path.join(root, 'APP_VERSION'), '1.0.0');
  fs.writeFileSync(path.join(root, 'run-tmg.bat'), '@echo off');
  fs.writeFileSync(path.join(root, 'server', 'server.js'), '// editor');
  fs.mkdirSync(path.join(root, 'locales'));
  fs.writeFileSync(path.join(root, 'locales', 'en-US.pak'), 'locale');
  const project = mkProject(base, 'root game');
  const result = exportGame(project, 'windows', { root });
  assert.ok(fs.existsSync(path.join(result.directory, 'root-game.exe')));
  assert.ok(fs.existsSync(path.join(result.directory, 'content_shell.pak')));
  assert.ok(fs.existsSync(path.join(result.directory, 'locales/en-US.pak')));
  assert.equal(fs.existsSync(path.join(result.directory, 'server')), false);
  assert.equal(fs.existsSync(path.join(result.directory, 'run-tmg.bat')), false);
  const bat = fs.readFileSync(path.join(result.directory, 'run.bat'), 'utf8');
  assert.match(bat, /\r\n/);
});

test('exports an HTML web folder and zip without external archive tools', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-export-web-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const project = mkProject(base, 'Web Game');
  const result = exportGame(project, 'web', { exportRoot: path.join(base, 'exports') });
  assert.equal(result.platform, 'web');
  assert.equal(result.name, 'Web-Game');
  assert.ok(fs.existsSync(path.join(result.directory, 'index.html')));
  assert.ok(fs.existsSync(path.join(result.directory, 'game.wasm')));
  assert.ok(fs.existsSync(path.join(result.directory, 'temf.js')));
  assert.ok(result.archive && fs.existsSync(result.archive));
  const zip = fs.readFileSync(result.archive);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.ok(zip.includes(Buffer.from('Web-Game-web/index.html')));
});

test('game export preserves user-set mixed-case names in folders, files, launchers and install destinations', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-export-case-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const runtime = path.join(base, 'runtime');
  mkRuntime(runtime);
  const project = path.join(base, 'project-folder');
  fs.mkdirSync(path.join(project, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(project, 'dist/index.html'), '<canvas id="game"></canvas>');
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ native: { title: 'MyGameHD', studioName: 'My Studio' } }));

  const linux = exportGame(project, 'linux', { root: runtime, linuxRuntime: runtime });
  assert.equal(linux.name, 'MyGameHD');
  assert.equal(linux.slug, 'mygamehd');
  assert.equal(path.basename(linux.directory), 'MyGameHD-linux');
  assert.equal(path.basename(linux.archive), 'MyGameHD-linux.tar.gz');
  assert.ok(fs.existsSync(linux.archive));
  const linuxInstall = fs.readFileSync(path.join(linux.directory, 'install.sh'), 'utf8');
  assert.match(linuxInstall, /^APP_NAME='MyGameHD'$/m);
  assert.match(linuxInstall, /^STUDIO_NAME='My Studio'$/m);
  assert.match(linuxInstall, /\$HOME\/\$STUDIO_NAME/);

  const win = exportGame(project, 'windows', { root: runtime, windowsRuntime: path.join(runtime, 'tma-windows') });
  assert.equal(win.name, 'MyGameHD');
  assert.equal(path.basename(win.directory), 'MyGameHD-windows');
  assert.ok(fs.existsSync(path.join(win.directory, 'MyGameHD.exe')));
  const winInstall = fs.readFileSync(path.join(win.directory, 'install.bat'), 'utf8');
  assert.match(winInstall, /set "DEST=%ROOT%\\MyGameHD"/);
  assert.match(winInstall, /Installed MyGameHD to:/);
  const ps1 = fs.readFileSync(path.join(win.directory, 'launch.ps1'), 'utf8');
  assert.match(ps1, /MyGameHD\.exe/);
});

test('export rejects unsupported platforms and missing runtimes', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-export-errors-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const project = mkProject(base, 'game');
  assert.throws(() => exportGame(project, 'mac', { root: base }), /Unsupported export platform/);
  assert.throws(() => exportGame(project, 'linux', { root: base }), /TMA Linux runtime is missing/);
  assert.throws(() => exportGame(project, 'windows', { root: base }), /TMA Windows runtime is missing/);
});
