// Owner: Time And Time Studio

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const listeners = new Map();

function onProgress(projectPath, callback) {
  if (!listeners.has(projectPath)) listeners.set(projectPath, []);
  const callbacks = listeners.get(projectPath);
  callbacks.push(callback);
  return function cleanup() {
    const index = callbacks.indexOf(callback);
    if (index >= 0) callbacks.splice(index, 1);
  };
}

function emitProgress(projectPath, message, type) {
  for (const callback of listeners.get(projectPath) || []) {
    try { callback(message, type); } catch (error) { /* ignore listener failures */ }
  }
}

function templateFilter(templateRoot) {
  return source => {
    const relative = path.relative(templateRoot, source);
    if (!relative) return true;
    return !relative.split(path.sep).some(part =>
      part === '.git' || part === 'website' || part === 'node_modules');
  };
}

function runTmeInit(projectPath) {
  return new Promise((resolve, reject) => {
    const isWindows = process.platform === 'win32';
    const command = isWindows ? 'cmd' : 'sh';
    const args = isWindows
      ? ['/c', '.\\TME\\tme\\bin\\tme.cmd init']
      : ['-c', './TME/tme/bin/tme init'];
    const child = spawn(command, args, {
      cwd: projectPath,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: isWindows,
    });
    let stderr = '';
    child.stderr.on('data', data => { stderr += data.toString(); });
    child.once('error', error => reject(new Error('TME init error: ' + error.message)));
    child.once('close', code => {
      if (code === 0) resolve();
      else reject(new Error('TME init failed: ' + stderr.trim()));
    });
  });
}

async function createProject(name, baseDir) {
  const projectPath = path.join(baseDir, name);
  const tmePath = path.join(projectPath, 'TME');
  if (fs.existsSync(projectPath)) {
    emitProgress(projectPath, 'Project directory already exists', 'step-fail');
    throw new Error('Project directory already exists: ' + projectPath);
  }

  try {
    await fs.promises.mkdir(projectPath, { recursive: true });
    emitProgress(projectPath, 'Creating project directory', 'step');

    const tmeTemplate = path.join(ROOT, 'TME');
    const tslTemplate = path.join(ROOT, 'TSL');
    if (!fs.existsSync(path.join(tmeTemplate, 'tme', 'bin', 'tme')) ||
        !fs.existsSync(path.join(tslTemplate, 'src', 'cli.js'))) {
      throw new Error('Bundled TME or TSL files are missing from the TMG installation');
    }

    emitProgress(projectPath, 'Copying bundled TME...', 'info');
    await fs.promises.cp(tmeTemplate, tmePath, {
      recursive: true,
      filter: templateFilter(tmeTemplate),
    });
    emitProgress(projectPath, 'Copying bundled TME', 'step');

    emitProgress(projectPath, 'Copying bundled TSL...', 'info');
    const tslPath = path.join(projectPath, 'TSL');
    await fs.promises.rm(tslPath, { recursive: true, force: true });
    await fs.promises.cp(tslTemplate, tslPath, {
      recursive: true,
      filter: templateFilter(tslTemplate),
    });
    emitProgress(projectPath, 'Copying bundled TSL', 'step');

    emitProgress(projectPath, 'Initializing TME project...', 'info');
    await runTmeInit(projectPath);
    emitProgress(projectPath, 'Initializing TME project', 'step');
    emitProgress(projectPath, 'Project ready.', 'info');
    emitProgress(projectPath, 'Project ready', 'step-success');

    return { name, path: projectPath, tmePath };
  } catch (error) {
    try { await fs.promises.rm(projectPath, { recursive: true, force: true }); } catch (_) {}
    emitProgress(projectPath, 'Project creation failed', 'step-fail');
    throw error;
  }
}

module.exports = { createProject, onProgress };
