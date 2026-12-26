// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { getRoot } = require('./paths');

function findTmeCli(_projectPath) {
  // Always use the engine bundled with TMG, never project-local TME/TSL.
  const bundled = path.join(getRoot(), 'TME', 'tme', 'bin', 'tme');
  return fs.existsSync(bundled) ? bundled : null;
}

function prevalidateProject(projectPath) {
  try {
    if (!projectPath || !fs.existsSync(projectPath) || !fs.statSync(projectPath).isDirectory()) return null;
    const strictPath = path.join(getRoot(), 'TSL', 'src', 'strict.js');
    if (!fs.existsSync(strictPath)) return null;
    const strict = require(strictPath);
    const result = strict.validateProject(projectPath);
    if (result.ok) return null;
    return 'TSL validation failed:\n' + strict.formatErrors(result.errors);
  } catch (err) {
    return 'TSL validation failed: ' + (err && err.message ? err.message : String(err));
  }
}

function runBuild(projectPath, onStdout, onStderr, onEnd) {
  const validationError = prevalidateProject(projectPath);
  if (validationError) {
    if (onStderr) onStderr(validationError + '\n');
    const error = new Error('TSL validation failed');
    error.stdout = '';
    error.stderr = validationError;
    const ended = { success: false, stdout: '', stderr: validationError };
    if (onEnd) onEnd(error, ended);
    return null;
  }

  const tmeCli = findTmeCli(projectPath);

  if (!tmeCli) {
    onEnd(new Error('TME CLI not found. Make sure the project has TME installed.'));
    return;
  }

  const command = process.execPath;
  const args = [tmeCli, 'build', projectPath];

  const buildProcess = spawn(command, args, {
    cwd: projectPath,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stdout = '';
  let stderr = '';
  let ended = false;
  const done = (err, result) => {
    if (ended) return;
    ended = true;
    if (onEnd) onEnd(err, result);
  };

  buildProcess.stdout.on('data', (data) => {
    const text = data.toString();
    stdout += text;
    if (onStdout) onStdout(text);
  });

  buildProcess.stderr.on('data', (data) => {
    const text = data.toString();
    stderr += text;
    if (onStderr) onStderr(text);
  });

  buildProcess.on('close', (code) => {
    if (code === 0) {
      done(null, { success: true, stdout, stderr });
    } else {
      const error = new Error('Build failed with exit code ' + code);
      error.stdout = stdout;
      error.stderr = stderr;
      done(error, { success: false, stdout, stderr, code });
    }
  });

  buildProcess.on('error', (err) => {
    err.stdout = stdout;
    err.stderr = stderr;
    done(err, { success: false, stdout, stderr });
  });

  return buildProcess;
}

function runBuildSync(projectPath) {
  return new Promise((resolve, reject) => {
    const stdout = [];
    const stderr = [];

    runBuild(
      projectPath,
      (data) => stdout.push(data),
      (data) => stderr.push(data),
      (err, result) => {
        if (err) {
          reject(Object.assign(err, { stdout: stdout.join(''), stderr: stderr.join('') }));
        } else {
          resolve(result);
        }
      }
    );
  });
}

module.exports = { runBuild, runBuildSync, findTmeCli, prevalidateProject };
