// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const { spawn } = require('child_process');
const path = require('path');

const processes = new Map();
const PROCESS_STATES = {
  idle: 'idle',
  running: 'running',
  success: 'success',
  failed: 'failed',
  cancelled: 'cancelled'
};

function spawnProcess(id, command, args, options = {}) {
  if (processes.has(id)) {
    const existing = processes.get(id);
    if (existing.status === PROCESS_STATES.running) {
      return { success: false, error: 'Process already running', state: existing.status };
    }
    // Allow restarting if previous process finished
    if (existing.status === PROCESS_STATES.success || existing.status === PROCESS_STATES.failed || existing.status === PROCESS_STATES.cancelled) {
      clearProcess(id);
    }
  }

  const detached = options.detached ?? process.platform !== 'win32';
  const proc = spawn(command, args, {
    ...options,
    shell: process.platform === 'win32',
    detached,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const processInfo = {
    id,
    pid: proc.pid,
    command,
    args,
    status: PROCESS_STATES.running,
    exitCode: null,
    stdout: '',
    stderr: '',
    proc,
    detached,
    startTime: Date.now(),
    endTime: null,
  };

  processes.set(id, processInfo);

  proc.stdout.on('data', (data) => {
    processInfo.stdout += data.toString();
    emitUpdate(id, processInfo);
  });

  proc.stderr.on('data', (data) => {
    processInfo.stderr += data.toString();
    emitUpdate(id, processInfo);
  });

  proc.on('close', (code) => {
    processInfo.exitCode = code;
    processInfo.status = code === 0 ? PROCESS_STATES.success : PROCESS_STATES.failed;
    processInfo.endTime = Date.now();
    processInfo.proc = null;
    emitUpdate(id, processInfo);
  });

  proc.on('error', (err) => {
    processInfo.status = PROCESS_STATES.failed;
    processInfo.error = err.message;
    processInfo.endTime = Date.now();
    emitUpdate(id, processInfo);
  });

  return { success: true, id, pid: proc.pid };
}

function killProcess(id) {
  const info = processes.get(id);
  if (!info) {
    return { success: false, error: 'Process not found' };
  }
  if (info.status !== PROCESS_STATES.running) {
    return { success: false, error: 'Process not running', state: info.status };
  }
  try {
    signalOwnedChild(info.proc, 'SIGTERM', info.detached);
    info.status = PROCESS_STATES.cancelled;
    info.endTime = Date.now();
    emitUpdate(id, info);
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

function signalOwnedChild(child, signal, detached) {
  if (!child || !child.pid) return;
  if (detached && process.platform !== 'win32') {
    try { process.kill(-child.pid, signal); return; } catch { /* process group may have exited */ }
  }
  try { child.kill(signal); } catch { /* already exited */ }
}

function getProcess(id) {
  const info = processes.get(id);
  if (!info) return null;
  return {
    id: info.id,
    pid: info.pid,
    command: info.command,
    args: info.args,
    status: info.status,
    exitCode: info.exitCode,
    stdout: info.stdout,
    stderr: info.stderr,
    startTime: info.startTime,
    endTime: info.endTime,
  };
}

function listProcesses() {
  const result = [];
  for (const [id, info] of processes) {
    result.push({
      id: info.id,
      pid: info.pid,
      command: info.command,
      args: info.args,
      status: info.status,
      exitCode: info.exitCode,
      stdout: info.stdout,
      stderr: info.stderr,
      startTime: info.startTime,
      endTime: info.endTime,
    });
  }
  return result;
}

function getProcessState(id) {
  const info = processes.get(id);
  return info ? info.status : null;
}

function isProcessRunning(id) {
  const info = processes.get(id);
  return info && info.status === PROCESS_STATES.running;
}

function waitForProcess(id, timeout = 60000) {
  return new Promise((resolve) => {
    const info = processes.get(id);
    if (!info) {
      resolve({ success: false, error: 'Process not found' });
      return;
    }

    if (info.status !== PROCESS_STATES.running) {
      resolve({ success: true, state: info.status, exitCode: info.exitCode });
      return;
    }

    const timeoutId = setTimeout(() => {
      resolve({ success: false, error: 'Process timed out' });
    }, timeout);

    const checkInterval = setInterval(() => {
      const current = processes.get(id);
      if (!current || current.status !== PROCESS_STATES.running) {
        clearInterval(checkInterval);
        clearTimeout(timeoutId);
        resolve({
          success: true,
          state: current ? current.status : 'cancelled',
          exitCode: current ? current.exitCode : null
        });
      }
    }, 100);
  });
}

const listeners = new Map();

function onProcessUpdate(id, callback) {
  if (!listeners.has(id)) {
    listeners.set(id, []);
  }
  listeners.get(id).push(callback);
}

function emitUpdate(id, info) {
  const cbs = listeners.get(id) || [];
  for (const cb of cbs) {
    try {
      cb(info);
    } catch (e) {
      // ignore
    }
  }
}

function clearProcess(id) {
  processes.delete(id);
  listeners.delete(id);
}

// Track processes owned elsewhere (build/game/update SSE flows) so the menu-bar
// indicators reflect reality. We only mirror state; the caller owns the child.
function registerExternal(id, command) {
  const existing = processes.get(id);
  if (existing) {
    existing.command = command;
    existing.status = PROCESS_STATES.running;
    existing.exitCode = null;
    existing.lastError = null;
    existing.startTime = Date.now();
    existing.endTime = null;
    existing.proc = null;
    existing.detached = false;
  } else {
    processes.set(id, {
      id,
      pid: null,
      command,
      args: [],
      status: PROCESS_STATES.running,
      exitCode: null,
      stdout: '',
      stderr: '',
      proc: null,
      detached: false,
      startTime: Date.now(),
      endTime: null
    });
  }
  return id;
}

function setExternalPid(id, pid) {
  const info = processes.get(id);
  if (info) {
    info.proc = pid && typeof pid === 'object' ? pid : null;
    info.pid = info.proc ? info.proc.pid : pid || null;
    if (info.proc) info.detached = true;
  }
}

function markExternalDone(id, success, exitCode) {
  const info = processes.get(id);
  if (!info) return;
  info.status = success ? PROCESS_STATES.success : PROCESS_STATES.failed;
  info.exitCode = exitCode;
  info.endTime = Date.now();
  info.pid = null;
  info.proc = null;
  info.detached = false;
}

function markExternalCancelled(id) {
  const info = processes.get(id);
  if (!info) return;
  info.status = PROCESS_STATES.cancelled;
  info.exitCode = null;
  info.endTime = Date.now();
  info.pid = null;
  info.proc = null;
  info.detached = false;
}

async function shutdownAll(timeoutMs = 7000) {
  const owned = [...processes.values()].filter((info) => info.status === PROCESS_STATES.running && info.proc);
  const children = owned.map((info) => info.proc).filter((child) => child && child.pid);
  const waitForClose = (child) => child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise((resolve) => child.once('close', resolve));

  for (const child of children) {
    const info = owned.find((item) => item.proc === child);
    signalOwnedChild(child, 'SIGTERM', info?.detached);
  }
  await Promise.race([
    Promise.all(children.map(waitForClose)),
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const info = owned.find((item) => item.proc === child);
    signalOwnedChild(child, 'SIGKILL', info?.detached);
  }
}

module.exports = {
  spawnProcess,
  killProcess,
  getProcess,
  listProcesses,
  getProcessState,
  isProcessRunning,
  waitForProcess,
  onProcessUpdate,
  clearProcess,
  registerExternal,
  setExternalPid,
  markExternalDone,
  markExternalCancelled,
  shutdownAll,
  PROCESS_STATES
};
