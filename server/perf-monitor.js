// TMG — Linux Performance Monitor (system GPU telemetry + app-only CPU/RAM) for Profiler SSE
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let prevCpuTotal = 0;
let prevCpuIdle = 0;

function readCpuPercent() {
  try {
    const first = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0];
    const parts = first.trim().split(/\s+/).slice(1).map(Number);
    const idle = (parts[3] || 0) + (parts[4] || 0);
    const total = parts.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    const dTotal = total - prevCpuTotal;
    const dIdle = idle - prevCpuIdle;
    prevCpuTotal = total;
    prevCpuIdle = idle;
    if (dTotal <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round(((dTotal - dIdle) / dTotal) * 1000) / 10));
  } catch {
    return null;
  }
}

function readMemoryInfo() {
  try {
    const raw = fs.readFileSync('/proc/meminfo', 'utf8');
    let totalKb = 0;
    let availKb = 0;
    for (const line of raw.split('\n')) {
      if (line.startsWith('MemTotal:')) totalKb = parseInt(line.replace(/\D+/g, ''), 10) || 0;
      else if (line.startsWith('MemAvailable:')) availKb = parseInt(line.replace(/\D+/g, ''), 10) || 0;
    }
    const usedKb = Math.max(0, totalKb - availKb);
    const rssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
    return {
      totalMb: Math.round(totalKb / 1024),
      usedMb: Math.round(usedKb / 1024),
      usedPercent: totalKb > 0 ? Math.round((usedKb / totalKb) * 1000) / 10 : 0,
      processRssMb: rssMb,
    };
  } catch {
    return { totalMb: 0, usedMb: 0, usedPercent: 0, processRssMb: 0 };
  }
}

const CPU_TICKS_PER_SECOND = 100;
const PROC_PAGE_KB = 4;
const appRoot = (() => {
  try { return path.resolve(require('./paths').getRoot()); } catch { return ''; }
})();
let prevAppTicks = null;
let prevAppTime = null;
let prevFallbackCpu = process.cpuUsage();
let prevFallbackTime = Date.now();

function isUnderAppRoot(value) {
  if (!appRoot || !value) return false;
  const resolved = path.resolve(value);
  return resolved === appRoot || resolved.startsWith(appRoot + path.sep);
}

function readProcessStat(pid) {
  try {
    const raw = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
    const close = raw.lastIndexOf(')');
    if (close < 0) return null;
    const fields = raw.slice(close + 2).trim().split(/\s+/);
    const ppid = Number(fields[1]);
    const ticks = (Number(fields[11]) || 0) + (Number(fields[12]) || 0);
    if (!Number.isFinite(ppid) || !Number.isFinite(ticks)) return null;
    return { pid: Number(pid), ppid, ticks };
  } catch {
    return null;
  }
}

function readProcessRssKb(pid) {
  try {
    const raw = fs.readFileSync('/proc/' + pid + '/status', 'utf8');
    const match = raw.match(/^VmRSS:\s+(\d+)\s+kB/m);
    return match ? Number(match[1]) || 0 : 0;
  } catch {
    return 0;
  }
}

function readProcessExecutable(pid) {
  try { return fs.readlinkSync('/proc/' + pid + '/exe'); } catch { return ''; }
}

function readProcessArgs(pid) {
  try {
    const raw = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8');
    return raw.split('\0').filter(Boolean);
  } catch {
    return [];
  }
}

function collectAppProcesses() {
  let entries;
  try { entries = fs.readdirSync('/proc').filter((entry) => /^\d+$/.test(entry)); }
  catch { return null; }

  const processes = [];
  const byPid = new Map();
  for (const pidEntry of entries) {
    const info = readProcessStat(pidEntry);
    if (!info) continue;
    info.exe = readProcessExecutable(info.pid);
    info.args = [];
    info.included = info.pid === process.pid || isUnderAppRoot(info.exe);
    if (!info.included) {
      const base = path.basename(info.exe || '').toLowerCase();
      if (/^node(?:js)?(?:-\d+(?:\.\d+)*)?$/.test(base) || base === 'tma' || base === 'tmg' || base === 'run-tmg') {
        info.args = readProcessArgs(info.pid);
        info.included = info.args.some((arg) => arg.startsWith(path.sep) && isUnderAppRoot(arg));
      }
    }
    if (info.pid === process.pid && !info.args.length) info.args = readProcessArgs(info.pid);
    processes.push(info);
    byPid.set(info.pid, info);
  }

  // Include any helper/renderer descendants of processes that belong to the app.
  let changed = true;
  while (changed) {
    changed = false;
    for (const info of processes) {
      if (info.included) continue;
      if (info.ppid && byPid.get(info.ppid)?.included) {
        info.included = true;
        changed = true;
      }
    }
  }

  const included = processes.filter((info) => info.included);
  let ticks = 0;
  let rssKb = 0;
  for (const info of included) {
    ticks += info.ticks;
    rssKb += readProcessRssKb(info.pid);
  }
  return { ticks, rssKb, processCount: included.length };
}

function readAppUsage() {
  const now = Date.now();
  let sample = collectAppProcesses();
  if (sample) {
    let cpuPercent = 0;
    if (prevAppTicks !== null && prevAppTime !== null && now > prevAppTime) {
      const deltaTicks = Math.max(0, sample.ticks - prevAppTicks);
      const elapsedSec = (now - prevAppTime) / 1000;
      const cores = Math.max(1, (os.cpus() || []).length);
      cpuPercent = Math.min(100, Math.round((deltaTicks / CPU_TICKS_PER_SECOND / elapsedSec / cores) * 1000) / 10);
    }
    prevAppTicks = sample.ticks;
    prevAppTime = now;
    return {
      cpuPercent,
      memoryMb: Math.round((sample.rssKb / 1024) * 10) / 10,
      processCount: sample.processCount,
    };
  }

  // Fallback (no /proc): only this Node process can be measured.
  const usage = process.cpuUsage(prevFallbackCpu);
  const elapsedMs = Math.max(1, now - prevFallbackTime);
  const cores = Math.max(1, (os.cpus() || []).length);
  const cpuPercent = Math.min(100, Math.round(((usage.user + usage.system) / 1000 / elapsedMs / cores) * 1000 * 100) / 10);
  prevFallbackCpu = process.cpuUsage();
  prevFallbackTime = now;
  return {
    cpuPercent,
    memoryMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
    processCount: 1,
  };
}

function readIntFile(filePath) {
  try {
    const n = parseInt(fs.readFileSync(filePath, 'utf8').trim(), 10);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function readGpuInfo() {
  try {
    const drmDir = '/sys/class/drm';
    const entries = fs.readdirSync(drmDir).filter((e) => /^card\d+$/.test(e));
    for (const card of entries) {
      const devDir = path.join(drmDir, card, 'device');
      const busy = readIntFile(path.join(devDir, 'gpu_busy_percent'));
      const vramUsed = readIntFile(path.join(devDir, 'mem_info_vram_used'));
      const vramTotal = readIntFile(path.join(devDir, 'mem_info_vram_total'));
      const gtCur = readIntFile(path.join(drmDir, card, 'gt_cur_freq_mhz'));
      const gtMax = readIntFile(path.join(drmDir, card, 'gt_max_freq_mhz'));

      let tempC = null;
      try {
        const hwmonBase = path.join(devDir, 'hwmon');
        const hwmons = fs.readdirSync(hwmonBase);
        for (const h of hwmons) {
          const t = readIntFile(path.join(hwmonBase, h, 'temp1_input'));
          if (t !== null) {
            tempC = Math.round(t / 100) / 10;
            break;
          }
        }
      } catch { /* no hwmon */ }

      if (busy !== null || vramUsed !== null || gtCur !== null) {
        const utilPercent = busy !== null
          ? busy
          : (gtCur !== null && gtMax > 0 ? Math.min(100, Math.round((gtCur / gtMax) * 100)) : null);
        return {
          card,
          utilPercent,
          vramUsedMb: vramUsed !== null ? Math.round(vramUsed / (1024 * 1024)) : null,
          vramTotalMb: vramTotal !== null ? Math.round(vramTotal / (1024 * 1024)) : null,
          freqMhz: gtCur,
          tempC,
        };
      }
    }
  } catch {
    // DRM sysfs unavailable
  }
  return { card: null, utilPercent: null, vramUsedMb: null, vramTotalMb: null, freqMhz: null, tempC: null };
}

function getSnapshot() {
  return {
    ts: Date.now(),
    cpuPercent: readCpuPercent(),
    memory: readMemoryInfo(),
    app: readAppUsage(),
    gpu: readGpuInfo(),
  };
}

module.exports = { getSnapshot };
