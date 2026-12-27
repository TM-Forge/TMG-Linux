// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const fs = require('fs');
const path = require('path');

function forbidden(message) { const error = new Error(message); error.statusCode = 403; return error; }
function inside(root, candidate) { const relative = path.relative(root, candidate); return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep); }
function resolveSafe(projectPath, relativePath = '') {
  if (typeof projectPath !== 'string' || !projectPath) throw forbidden('An open project is required.');
  if (typeof relativePath !== 'string') throw forbidden('Invalid project-relative path.');
  const root = path.resolve(projectPath);
  const resolved = path.resolve(root, relativePath);
  if (!inside(root, resolved)) throw forbidden('Files must stay inside the project folder.');
  const realRoot = fs.realpathSync(root);
  let existing = resolved;
  // Check the nearest existing ancestor, also for new files and folders.
  // lstat detects dangling links instead of treating them as new paths.
  while (true) {
    try { fs.lstatSync(existing); break; }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(existing);
      if (parent === existing) throw error;
      existing = parent;
    }
  }
  let realExisting;
  try { realExisting = fs.realpathSync(existing); }
  catch (error) { if (error.code === 'ENOENT') throw forbidden('Broken symbolic links cannot be used.'); throw error; }
  if (!inside(realRoot, realExisting)) throw forbidden('Symbolic links cannot leave the project folder.');
  return resolved;
}

function readFile(projectPath, relativePath) {
  const fullPath = resolveSafe(projectPath, relativePath);
  return fs.readFileSync(fullPath, 'utf-8');
}

function writeFile(projectPath, relativePath, content) {
  const fullPath = resolveSafe(projectPath, relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf-8');
}

function writeFileBinary(projectPath, relativePath, buffer) {
  const fullPath = resolveSafe(projectPath, relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, buffer);
}

function createFile(projectPath, relativePath) {
  const fullPath = resolveSafe(projectPath, relativePath);
  fs.writeFileSync(fullPath, '', 'utf-8');
}

function createFolder(projectPath, relativePath) {
  const fullPath = resolveSafe(projectPath, relativePath);
  fs.mkdirSync(fullPath, { recursive: true });
}

function rename(projectPath, oldRelativePath, newName) {
  const oldPath = resolveSafe(projectPath, oldRelativePath);
  if (typeof newName !== 'string' || !newName || newName === '.' || newName === '..' || /[\\/]/.test(newName)) throw forbidden('Use a file or folder name without path separators.');
  const newPath = resolveSafe(projectPath, path.join(path.dirname(oldRelativePath), newName));
  fs.renameSync(oldPath, newPath);
}

function deleteItem(projectPath, relativePath) {
  const fullPath = resolveSafe(projectPath, relativePath);
  const stats = fs.statSync(fullPath);
  
  if (stats.isDirectory()) {
    fs.rmSync(fullPath, { recursive: true });
  } else {
    fs.unlinkSync(fullPath);
  }
}

function listDirectory(projectPath, relativePath, includeHidden) {
  const fullPath = resolveSafe(projectPath, relativePath);
  const entries = [];
  const items = fs.readdirSync(fullPath, { withFileTypes: true });

  const isProjectRoot = !relativePath || relativePath === '.' || relativePath === '';
  for (const item of items) {
    if (!includeHidden && item.name.startsWith('.')) continue;
    // Export output is an internal build artifact; keep it out of the TMG explorer.
    if (isProjectRoot && item.isDirectory() && item.name === 'exports') continue;
    
    const itemPath = relativePath ? relativePath + '/' + item.name : item.name;
    
    let stats;
    try { stats = fs.statSync(resolveSafe(projectPath, itemPath)); }
    catch (error) { if (error.statusCode === 403 || error.code === 'ENOENT') continue; throw error; }
    entries.push({
      type: stats.isDirectory() ? 'folder' : 'file', name: item.name, path: itemPath,
      size: stats.isDirectory() ? null : stats.size
    });
  }

  return entries;
}

module.exports = {
  resolveSafe,
  readFile,
  writeFile,
  writeFileBinary,
  createFile,
  createFolder,
  rename,
  deleteItem,
  listDirectory
};
