// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const fs = require('fs');
const path = require('path');

const TME_DIR = 'TME';

function findProjectRoot(directory) {
  if (fs.existsSync(path.join(directory, '.tmeconfig'))) return directory;
  const tmePath = path.join(directory, TME_DIR);
  if (fs.existsSync(tmePath) && fs.statSync(tmePath).isDirectory()) {
    const tmeFiles = fs.readdirSync(tmePath);
    return tmeFiles.includes('tme') || tmeFiles.includes('TSL') ? directory : null;
  }
  return null;
}

function scanDirectory(dir, relativePath = '') {
  const entries = [];
  const items = fs.readdirSync(dir, { withFileTypes: true });

  for (const item of items) {
    if (item.name.startsWith('.')) continue;

    const fullPath = path.join(dir, item.name);
    const relPath = relativePath ? relativePath + '/' + item.name : item.name;

    if (item.isDirectory()) {
      entries.push({
        type: 'folder',
        name: item.name,
        path: relPath,
        fullPath: fullPath,
        children: []
      });
    } else {
      entries.push({
        type: 'file',
        name: item.name,
        path: relPath,
        fullPath: fullPath
      });
    }
  }

  return entries;
}

function loadProject(projectPath) {
  const resolvedPath = path.resolve(projectPath);
  const root = findProjectRoot(resolvedPath);

  if (!root) {
    return null;
  }

  const entries = scanDirectory(root);

  return {
    name: path.basename(root),
    path: root,
    structure: entries
  };
}

module.exports = { loadProject, findProjectRoot };
