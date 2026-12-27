// Owner: Time And Time Studio
'use strict';
const fs = require('fs');
const path = require('path');

function loadBuildConfig(projectDir) {
  const filename = path.join(projectDir, '.tmeconfig');
  if (!fs.existsSync(filename)) return { exclude: [] };
  let data;
  try { data = JSON.parse(fs.readFileSync(filename, 'utf8')); }
  catch (error) { throw new Error('Invalid .tmeconfig JSON: ' + error.message); }
  return validateBuildConfig(data);
}
function validateBuildConfig(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || (data.exclude !== undefined && !Array.isArray(data.exclude))) throw new Error('.tmeconfig must contain an object with an "exclude" array of relative file or folder paths.');
  const exclude = (data.exclude || []).map(value => {
    if (typeof value !== 'string') throw new Error('.tmeconfig: every excluded path must be a string.');
    const normalized = value.trim().replace(/\\/g, '/').replace(/\/+$/, '');
    if (!normalized || normalized.startsWith('/') || /^[a-z]:/i.test(normalized) || normalized.split('/').includes('..') || /[*?\[\]]/.test(normalized)) throw new Error('.tmeconfig: use project-relative file or folder paths without wildcards or "..": ' + value);
    const relative = path.posix.normalize(normalized).replace(/^\.\//, '');
    if (relative === '.') throw new Error('.tmeconfig cannot exclude the entire project.');
    return relative;
  });
  return { ...data, exclude: [...new Set(exclude)] };
}
function createBuildFilter(projectDir, config = loadBuildConfig(projectDir)) {
  const root = path.resolve(projectDir);
  return filename => {
    const relative = path.relative(root, filename).split(path.sep).join('/');
    if (!relative) return false;
    const parts = relative.split('/');
    if (parts.some(part => part.startsWith('.') || part === 'node_modules' || part === 'dist' || part === 'exports')) return true;
    if (parts[0] === 'TME' || parts[0] === 'TSL') return true;
    return config.exclude.some(entry => relative === entry || relative.startsWith(entry + '/'));
  };
}
module.exports = { loadBuildConfig, validateBuildConfig, createBuildFilter };
