// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const SERVER_DIR = path.resolve(__dirname);

function getRoot() {
  return ROOT;
}

function getPublic() {
  return PUBLIC;
}

function getServerDir() {
  return SERVER_DIR;
}

// User data directory (recent projects, settings). Never inside the
// package itself — a global npm install must not be written to, and
// package updates would wipe state. Override with TMG_HOME.
function getDataDir() {
  const dir = process.env.TMG_HOME || path.join(os.homedir(), '.tmg-studio');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    // Fall through — callers handle unwritable locations gracefully.
  }
  return dir;
}

module.exports = { getRoot, getPublic, getServerDir, getDataDir };
