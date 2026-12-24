// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');

const runningGames = new Map();

function findTmeCli(projectPath) {
  const possiblePaths = [
    path.join(projectPath, 'TME', 'tme', 'bin', 'tme'),
    path.join(projectPath, 'TME', 'tme', 'bin', 'tme.cmd'),
    path.join(projectPath, 'tme', 'bin', 'tme'),
    path.join(projectPath, 'tme', 'bin', 'tme.cmd')
  ];

  for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
      return p;
    }
  }

  return null;
}

function findBuildOutput(projectPath) {
  const possiblePaths = [
    path.join(projectPath, 'build', 'index.html'),
    path.join(projectPath, 'dist', 'index.html'),
    path.join(projectPath, 'out', 'index.html')
  ];

  for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
      return p;
    }
  }

  return null;
}

function startGame(projectPath, onStdout, onStderr, onEnd) {
  const tmeCli = findTmeCli(projectPath);
  const buildOutput = findBuildOutput(projectPath);

  if (!tmeCli) {
    onEnd(new Error('TME CLI not found. Please build the project first.'));
    return null;
  }

  if (!buildOutput) {
    onEnd(new Error('Build output not found. Please build the project first.'));
    return null;
  }

  const isWindows = process.platform === 'win32';
  const command = isWindows ? 'cmd.exe' : tmeCli;
  const args = isWindows ? ['/c', tmeCli, 'run'] : ['run'];

  const gameProcess = spawn(command, args, {
    cwd: projectPath,
    shell: isWindows,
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

  gameProcess.stdout.on('data', (data) => {
    const text = data.toString();
    stdout += text;
    if (onStdout) onStdout(text);
  });

  gameProcess.stderr.on('data', (data) => {
    const text = data.toString();
    stderr += text;
    if (onStderr) onStderr(text);
  });

  gameProcess.on('close', (code) => {
    if (code === 0) {
      done(null, { success: true, stdout, stderr });
    } else {
      const error = new Error('Game exited with code ' + code);
      error.stdout = stdout;
      error.stderr = stderr;
      done(error, { success: false, stdout, stderr, code });
    }
  });

  gameProcess.on('error', (err) => {
    err.stdout = stdout;
    err.stderr = stderr;
    done(err, { success: false, stdout, stderr });
  });

  return gameProcess;
}

function stopGame(projectPath) {
  const key = projectPath;
  const process = runningGames.get(key);

  if (process) {
    process.kill();
    runningGames.delete(key);
    return true;
  }

  return false;
}

function isGameRunning(projectPath) {
  return runningGames.has(projectPath);
}

function getGameStatus(projectPath) {
  return runningGames.has(projectPath) ? 'running' : 'stopped';
}

module.exports = { startGame, stopGame, isGameRunning, getGameStatus, runningGames, findBuildOutput };
