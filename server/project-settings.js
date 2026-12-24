// Owner: Time And Time Studio
'use strict';
const fs = require('fs');
const files = require('./file-system');
const { validateBuildConfig } = require('../TME/tme/src/build/build-config');
function read(project) {
  const filename = files.resolveSafe(project, '.tmeconfig');
  if (!fs.existsSync(filename)) return { config: { exclude: [] }, warning: '' };
  try { return { config: validateBuildConfig(JSON.parse(fs.readFileSync(filename, 'utf8'))), warning: '' }; }
  catch (error) {
    if (error.code) throw error;
    return { config: { exclude: [] }, warning: 'The existing .tmeconfig is invalid. Saving replaces it with the paths below. ' + error.message };
  }
}
function save(project, exclude) {
  const previous = read(project).config;
  const config = validateBuildConfig({ ...previous, exclude });
  files.writeFile(project, '.tmeconfig', JSON.stringify(config, null, 2) + '\n');
  return config;
}
module.exports = { read, save };
