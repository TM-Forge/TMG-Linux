// SPDX-License-Identifier: GPL-3.0-or-later
// Owner: Time And Time Studio
// Project studio name helpers shared by native and TMA game exports.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_STUDIO_NAME = 'Time And Time Studio';

function validateStudioName(value) {
  const studio = String(value ?? '').trim();
  if (!studio) return { ok: true, name: DEFAULT_STUDIO_NAME };
  if (studio === '.' || studio === '..' || /[\\/\0\r\n]/.test(studio)) {
    return { ok: false, error: 'native.studioName must be a single folder name without path separators' };
  }
  return { ok: true, name: studio };
}

function readProjectStudioName(projectDir) {
  try {
    const file = path.join(path.resolve(projectDir), '.tmeconfig');
    if (!fs.existsSync(file)) return DEFAULT_STUDIO_NAME;
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    const raw = config && config.native && typeof config.native === 'object' ? config.native.studioName : '';
    if (typeof raw !== 'string') return DEFAULT_STUDIO_NAME;
    const result = validateStudioName(raw);
    return result.ok ? result.name : DEFAULT_STUDIO_NAME;
  } catch {
    return DEFAULT_STUDIO_NAME;
  }
}

function readProjectTitle(projectDir) {
  try {
    const file = path.join(path.resolve(projectDir), '.tmeconfig');
    if (!fs.existsSync(file)) return '';
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    const raw = config && config.native && typeof config.native === 'object' ? config.native.title : '';
    return typeof raw === 'string' ? raw.trim() : '';
  } catch {
    return '';
  }
}

function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

function powershellQuote(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

module.exports = {
  DEFAULT_STUDIO_NAME, validateStudioName, readProjectStudioName, readProjectTitle,
  shellQuote, powershellQuote,
};
