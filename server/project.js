// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const fs = require('fs');
const path = require('path');
const { getRoot, getDataDir } = require('./paths');

// State lives in the user data dir (~/.tmg-studio) so a global npm
// install never writes into the package directory. A legacy
// ROOT/.projects.json from a source checkout is migrated on first read.
function getStateFile() {
  return path.join(getDataDir(), 'projects.json');
}

function getLegacyStateFile() {
  return path.join(getRoot(), '.projects.json');
}

function saveProjects(data) {
  fs.writeFileSync(getStateFile(), JSON.stringify(data, null, 2), 'utf-8');
}

function loadProjects() {
  try {
    const data = fs.readFileSync(getStateFile(), 'utf-8');
    return JSON.parse(data);
  } catch (e) {
    // No (or unreadable) state in the data dir — try the legacy file.
  }
  try {
    const data = JSON.parse(fs.readFileSync(getLegacyStateFile(), 'utf-8'));
    saveProjects(data);
    return data;
  } catch (e) {
    return { projects: [] };
  }
}

function listProjects() {
  return loadProjects().projects;
}

function saveProject(projectPath) {
  const data = loadProjects();
  const normalized = path.normalize(projectPath);
  const existing = data.projects.findIndex(p => path.normalize(p.path) === normalized);
  if (existing >= 0) {
    data.projects[existing] = { name: path.basename(normalized), path: normalized, openedAt: Date.now() };
  } else {
    data.projects.push({ name: path.basename(normalized), path: normalized, openedAt: Date.now() });
  }
  saveProjects(data);
}

function removeProject(projectPath) {
  const data = loadProjects();
  const normalized = path.normalize(projectPath);
  data.projects = data.projects.filter(p => path.normalize(p.path) !== normalized);
  saveProjects(data);
}

function getProjectName(projectPath) {
  return path.basename(path.normalize(projectPath));
}

function isPathInsideProject(filePath, projectPath) {
  const normalizedFile = path.normalize(filePath);
  const normalizedProject = path.normalize(projectPath);
  return normalizedFile === normalizedProject ||
    normalizedFile.startsWith(normalizedProject + path.sep);
}

module.exports = { listProjects, saveProject, removeProject, getProjectName, isPathInsideProject, saveProjects, loadProjects };
