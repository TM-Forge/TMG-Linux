// Owner: Time And Time Studio
// Automatic TMG UI language file discovery (public/lang/tmg.<code>).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { getPublic } = require('./paths');

const LOCALE_RE = /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})?$/i;
const FILE_RE = /^tmg\.([a-z]{2,3}(?:[-_][a-z0-9]{2,8})?)(?:\.json)?$/i;

function languageDir() {
  return path.join(getPublic(), 'lang');
}

function parseLanguageFile(filename) {
  const match = FILE_RE.exec(filename);
  if (!match) return null;
  const code = match[1].toLowerCase();
  let data;
  try {
    data = JSON.parse(fs.readFileSync(path.join(languageDir(), filename), 'utf8'));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !data.strings || typeof data.strings !== 'object' || Array.isArray(data.strings)) return null;
  const strings = {};
  for (const [key, value] of Object.entries(data.strings)) {
    if (typeof value === 'string') strings[key] = value;
  }
  return {
    code,
    locale: typeof data.locale === 'string' && data.locale ? data.locale : code,
    name: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : code.toUpperCase(),
    fileName: filename,
    strings,
  };
}

// Scans public/lang every call so a newly dropped tmg.<code> file (for example
// tmg.th) is picked up automatically without editing code or restarting.
function listLanguages() {
  const dir = languageDir();
  if (!fs.existsSync(dir)) return [];
  const found = new Map();
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const names = entries.filter(entry => entry.isFile() && FILE_RE.test(entry.name)).map(entry => entry.name)
    .sort((a, b) => {
      // Prefer the exact tmg.<code> file over tmg.<code>.json when both exist.
      const aj = /\.json$/i.test(a) ? 1 : 0;
      const bj = /\.json$/i.test(b) ? 1 : 0;
      return aj - bj || a.localeCompare(b);
    });
  for (const name of names) {
    const parsed = parseLanguageFile(name);
    if (!parsed) continue;
    if (!found.has(parsed.code)) found.set(parsed.code, parsed);
  }
  return Array.from(found.values())
    .map(item => ({ code: item.code, locale: item.locale, name: item.name }))
    .sort((a, b) => (a.code === 'en' ? -1 : b.code === 'en' ? 1 : a.name.localeCompare(b.name)));
}

function getLanguage(code) {
  const normalized = String(code || '').toLowerCase();
  if (!LOCALE_RE.test(normalized)) return null;
  const dir = languageDir();
  if (!fs.existsSync(dir)) return null;
  const candidates = [`tmg.${normalized}`, `tmg.${normalized}.json`];
  for (const filename of candidates) {
    const full = path.join(dir, filename);
    if (!fs.existsSync(full)) continue;
    const parsed = parseLanguageFile(filename);
    if (parsed) return { code: parsed.code, locale: parsed.locale, name: parsed.name, strings: parsed.strings };
  }
  return null;
}

module.exports = { listLanguages, getLanguage, languageDir };
