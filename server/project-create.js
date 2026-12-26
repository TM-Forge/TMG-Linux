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

function runTmeInit(projectPath) {
  return new Promise((resolve, reject) => {
    const tmeCli = path.join(ROOT, 'TME', 'tme', 'bin', 'tme');
    if (!fs.existsSync(tmeCli)) {
      reject(new Error('Bundled TME CLI is missing from the TMG installation'));
      return;
    }
    const child = spawn(process.execPath, [tmeCli, 'init', projectPath], {
      cwd: projectPath,
      stdio: ['ignore', 'pipe', 'pipe'],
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

    emitProgress(projectPath, 'Initializing TME project...', 'info');
    await runTmeInit(projectPath);
    emitProgress(projectPath, 'Initializing TME project', 'step');
    emitProgress(projectPath, 'Project ready.', 'info');
    emitProgress(projectPath, 'Project ready', 'step-success');

    return { name, path: projectPath };
  } catch (error) {
    try { await fs.promises.rm(projectPath, { recursive: true, force: true }); } catch (_) {}
    emitProgress(projectPath, 'Project creation failed', 'step-fail');
    throw error;
  }
}

module.exports = { createProject, onProgress };
