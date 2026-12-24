// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const path = require('path');
const fs = require('fs');

const ASSET_EXTENSIONS = [
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico',
  '.mp3', '.wav', '.ogg', '.mp4', '.webm', '.json', '.txt', '.ttf', '.otf', '.woff', '.woff2'
];

function findAssets(projectPath) {
  const assets = [];

  function scanDir(dir) {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);

        if (entry.isDirectory()) {
          // Skip dependencies, hidden directories, and the bundled engine source
          if (!entry.name.startsWith('.') && entry.name !== 'node_modules' && entry.name !== 'TME') {
            scanDir(fullPath);
          }
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (ASSET_EXTENSIONS.includes(ext)) {
            // Return relative path from project path
            const relativePath = path.relative(projectPath, fullPath);
            assets.push({
              name: entry.name,
              path: relativePath.replace(/\\/g, '/'),
              ext: ext,
              size: entry.size
            });
          }
        }
      }
    } catch (err) {
      // Ignore errors from unreadable directories
    }
  }

  scanDir(projectPath);
  return assets;
}

function findAssetsByExtension(projectPath, ext) {
  const assets = findAssets(projectPath);
  return assets.filter(a => a.ext === ext.toLowerCase());
}

function findAssetByName(projectPath, name) {
  const assets = findAssets(projectPath);
  return assets.find(a => a.name === name || a.path === name);
}

function suggestAssets(projectPath, partial) {
  const assets = findAssets(projectPath);
  if (!partial) {
    return assets.slice(0, 50); // Return up to 50 assets if no partial
  }

  return assets.filter(a =>
    a.name.toLowerCase().includes(partial.toLowerCase()) ||
    a.path.toLowerCase().includes(partial.toLowerCase())
  ).slice(0, 20); // Return up to 20 matches
}

module.exports = { findAssets, findAssetsByExtension, findAssetByName, suggestAssets, ASSET_EXTENSIONS };
