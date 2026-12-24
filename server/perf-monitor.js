// TMG — Linux System Performance Monitor (CPU / RAM / GPU) for Profiler SSE
'use strict';

const fs = require('node:fs');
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
    gpu: readGpuInfo(),
  };
}

module.exports = { getSnapshot };
