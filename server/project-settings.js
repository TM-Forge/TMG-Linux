// Owner: Time And Time Studio
'use strict';
const fs = require('fs');
const files = require('./file-system');
const { validateBuildConfig } = require('../TME/tme/src/build/build-config');
const { validateNativeSettings } = require('./native/export');
function read(project) {
  const filename = files.resolveSafe(project, '.tmeconfig');
  if (!fs.existsSync(filename)) return { config: { exclude: [] }, warning: '' };
  try { return { config: validateBuildConfig(JSON.parse(fs.readFileSync(filename, 'utf8'))), warning: '' }; }
  catch (error) {
    if (error.code) throw error;
    return { config: { exclude: [] }, warning: 'The existing .tmeconfig is invalid. Saving replaces it with the paths below. ' + error.message };
  }
}
function save(project, exclude, nativeInput) {
  const previous = read(project).config;
  const config = { ...previous, exclude };
  if (nativeInput !== undefined) {
    const native = validateNativeSettings(project, nativeInput);
    if (Object.keys(native).length > 0) config.native = native;
    else delete config.native;
  }
  const validated = validateBuildConfig(config);
  files.writeFile(project, '.tmeconfig', JSON.stringify(validated, null, 2) + '\n');
  return validated;
}
module.exports = { read, save };
