// Owner: Time And Time Studio
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {getDataDir} = require('./paths');
const privateKey = key => key.startsWith('tmg-spotify-') || key === '_spharmony_device_id';
const validKey = key => typeof key === 'string' && key.length <= 4096 && !key.includes('\0') && (key.startsWith('tmg-') || key.startsWith('tilemap_') || key === '_spharmony_device_id');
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
function result(app, spotify) { return {values:{...app.values,...spotify.values}, revision:{app:app.revision,spotify:spotify.revision}}; }
function read() { return result(load('app-state.json'), load('spotify-state.json')); }
function update(changes, onlyMissing = false) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes) || typeof onlyMissing !== 'boolean') throw Error('Invalid JSON state update.');
  for (const [key,value] of Object.entries(changes)) if (!validKey(key) || (value !== null && typeof value !== 'string')) throw Error('Invalid JSON state key or value.');
  const app = load('app-state.json'), spotify = load('spotify-state.json');
  const changed = new Set();
  for (const [key,value] of Object.entries(changes)) {
    const name = privateKey(key) ? 'spotify' : 'app', data = name === 'spotify' ? spotify : app;
    // Null is a persisted deletion, so another origin's old browser data
    // cannot restore a value which the user has already removed.
    if (onlyMissing && Object.hasOwn(data.values,key)) continue;
    if (data.values[key] === value) continue;
    data.values[key] = value; changed.add(name);
  }
  for (const name of changed) {
    const data = name === 'spotify' ? spotify : app;
    data.revision++;
    write(name === 'spotify' ? 'spotify-state.json' : 'app-state.json', data);
  }
  return result(app,spotify);
}
module.exports = {read,update,validKey};
