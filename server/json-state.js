// Owner: Time And Time Studio
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {getDataDir} = require('./paths');
const validKey = key => typeof key === 'string' && key.length <= 4096 && !key.includes('\0') && (key.startsWith('tmg-') || key.startsWith('tilemap_'));
function load(name) {
  const filename = path.join(getDataDir(), name);
  try {
    if (fs.lstatSync(filename).isSymbolicLink()) throw Error('State files cannot be symbolic links.');
    const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (data.version !== 1 || !Number.isSafeInteger(data.revision) || !data.values || typeof data.values !== 'object' || Array.isArray(data.values)) throw Error('Invalid state format.');
    return data;
  } catch (error) {
    if (error.code === 'ENOENT') return {version:1, revision:0, values:{}};
    throw Error('Could not read ' + name + ': ' + error.message);
  }
}
function write(name, data) {
  const filename = path.join(getDataDir(), name), temporary = filename + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', {flag:'wx', mode:0o600});
    if (fs.existsSync(filename) && fs.lstatSync(filename).isSymbolicLink()) throw Error('State files cannot be symbolic links.');
    fs.renameSync(temporary, filename);
  } finally { fs.rmSync(temporary, {force:true}); }
}
function result(app) { return {values:app.values, revision:{app:app.revision}}; }
function read() { return result(load('app-state.json')); }
function update(changes, onlyMissing = false) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes) || typeof onlyMissing !== 'boolean') throw Error('Invalid JSON state update.');
  for (const [key,value] of Object.entries(changes)) if (!validKey(key) || (value !== null && typeof value !== 'string')) throw Error('Invalid JSON state key or value.');
  const app = load('app-state.json');
  let changed = false;
  for (const [key,value] of Object.entries(changes)) {
    // Null is a persisted deletion, so another origin's old browser data
    // cannot restore a value which the user has already removed.
    if (onlyMissing && Object.hasOwn(app.values,key)) continue;
    if (app.values[key] === value) continue;
    app.values[key] = value; changed = true;
  }
  if (changed) {
    app.revision++;
    write('app-state.json', app);
  }
  return result(app);
}
module.exports = {read,update,validKey};
