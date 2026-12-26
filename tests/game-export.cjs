'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { exportGame } = require('../server/game-export');

function mkRuntime(root) {
  fs.writeFileSync(path.join(root, 'tma'), '#!/bin/sh\necho tma\n');
  fs.chmodSync(path.join(root, 'tma'), 0o755);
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
  fs.writeFileSync(path.join(project, 'dist/index.html'), '<canvas id="game"></canvas><script type="module" src="./game.js"></script>');
  fs.writeFileSync(path.join(project, 'dist/game.js'), 'console.log("game");');
  fs.writeFileSync(path.join(project, 'dist/style.css'), 'body{margin:0}');
  fs.writeFileSync(path.join(project, 'dist/assets/hero.png'), 'png');
  fs.writeFileSync(path.join(project, '.tmeconfig'), JSON.stringify({ native: { studioName: 'Studio Name' } }));
  return project;
}

test('exports a Linux game with embedded TMA-Linux runtime and launcher', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-export-linux-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const runtime = path.join(base, 'runtime');
  fs.mkdirSync(runtime);
  mkRuntime(runtime);
  const project = mkProject(base, 'Sky Run');

  const first = exportGame(project, 'linux', { root: runtime, linuxRuntime: runtime });
  assert.equal(first.platform, 'linux');
  assert.equal(first.name, 'Sky-Run');
  assert.equal(first.slug, 'sky-run');
  assert.ok(fs.existsSync(path.join(first.directory, 'tma')));
  assert.ok(fs.existsSync(path.join(first.directory, 'content_shell.pak')));
  assert.ok(fs.existsSync(path.join(first.directory, 'launch.cjs')));
  assert.ok(fs.existsSync(path.join(first.directory, 'run.sh')));
  assert.ok(fs.existsSync(path.join(first.directory, 'install.sh')));
  assert.ok(fs.existsSync(path.join(first.directory, 'game/index.html')));
  assert.ok(fs.existsSync(path.join(first.directory, 'game/assets/hero.png')));
  assert.equal(spawnSync(process.execPath, ['--check', path.join(first.directory, 'launch.cjs')]).status, 0);
  assert.equal(spawnSync('bash', ['-n', path.join(first.directory, 'run.sh')]).status, 0);
  assert.equal(spawnSync('bash', ['-n', path.join(first.directory, 'install.sh')]).status, 0);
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
  fs.writeFileSync(path.join(project, 'dist/game.js'), 'console.log("new");');
  const second = exportGame(project, 'linux', { root: runtime, linuxRuntime: runtime });
  assert.equal(fs.existsSync(path.join(second.directory, 'game/stale.txt')), false);
  assert.equal(fs.readFileSync(path.join(second.directory, 'game/game.js'), 'utf8'), 'console.log("new");');
});

test('exports a Windows game with renamed TMA .exe and Windows launch/install scripts', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-export-windows-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const runtime = path.join(base, 'runtime');
  fs.mkdirSync(runtime);
  mkRuntime(runtime);
  const project = mkProject(base, 'space game');

  const result = exportGame(project, 'windows', { root: runtime, windowsRuntime: path.join(runtime, 'tma-windows') });
  assert.equal(result.platform, 'windows');
  assert.equal(result.name, 'space-game');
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

test('exports an HTML web folder and zip without external archive tools', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-export-web-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const project = mkProject(base, 'Web Game');
  const result = exportGame(project, 'web', { exportRoot: path.join(base, 'exports') });
  assert.equal(result.platform, 'web');
  assert.equal(result.name, 'Web-Game');
  assert.ok(fs.existsSync(path.join(result.directory, 'index.html')));
  assert.ok(fs.existsSync(path.join(result.directory, 'game.js')));
  assert.ok(result.archive && fs.existsSync(result.archive));
  const zip = fs.readFileSync(result.archive);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.ok(zip.includes(Buffer.from('Web-Game-web/index.html')));
});

test('export rejects unsupported platforms and missing runtimes', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tmg-export-errors-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const project = mkProject(base, 'game');
  assert.throws(() => exportGame(project, 'mac', { root: base }), /Unsupported export platform/);
  assert.throws(() => exportGame(project, 'linux', { root: base }), /TMA Linux runtime is missing/);
  assert.throws(() => exportGame(project, 'windows', { root: base }), /TMA Windows runtime is missing/);
});
