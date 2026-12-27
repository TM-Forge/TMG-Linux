#!/usr/bin/env node

/**
 * TME Build Program
 * 
 * Copyright (C) 2026 Time And Time Studio
 * 
 * 
 * Date: 20/09/2026
 */

'use strict';

const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { compactRuntime } = require('./compact-runtime');
const { loadBuildConfig, createBuildFilter } = require('./build-config');
const strict = require(path.join(__dirname, '..', '..', '..', '..', 'TSL', 'src', 'strict.js'));

const TME_ROOT = path.resolve(__dirname, '..', '..', '..');
const TSL_DIR = path.join(TME_ROOT, '..', 'TSL');
const TSL_CLI = path.join(TSL_DIR, 'src', 'cli.js');

const REQUIRED_DIST_FILES = ['temf.js', 'temf-webgpu.js', 'temf-webgl.js', 'game.js', 'index.html', 'style.css'];

function validateProject(projectDir) {
  projectDir = path.resolve(projectDir);

  if (!fs.existsSync(projectDir)) {
    throw new Error(`Project directory not found: ${projectDir}`);
  }

  const gamePath = path.join(projectDir, 'game.tsl');
  if (!fs.existsSync(gamePath)) {
    throw new Error('Missing required file: game.tsl');
  }

  for (const reserved of ['temf.tsl', 'temf-webgpu.tsl', 'temf-webgl.tsl']) {
    if (fs.existsSync(path.join(projectDir, reserved))) {
      throw new Error(`${reserved} conflicts with the bundled runtime output name`);
    }
  }

  return { projectDir, gamePath };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function gameTitle(projectDir, config) {
  const fromConfig = config && config.native && typeof config.native.title === 'string'
    ? config.native.title.trim() : '';
  return fromConfig || path.basename(projectDir);
}

function projectFiles(projectDir, config) {
  const isExcluded = createBuildFilter(projectDir, config);
  const files = [];
  function scan(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (isExcluded(fullPath)) continue;
      if (entry.isDirectory()) {
        if (['node_modules', 'dist'].includes(entry.name) || entry.name.startsWith('.')) continue;
        if (path.resolve(fullPath) === path.resolve(projectDir, 'TME') ||
            path.resolve(fullPath) === path.resolve(projectDir, 'TSL')) continue;
        scan(fullPath);
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
  }
  scan(projectDir);
  return files;
}

function lineOf(source, index) {
  return source.slice(0, index).split('\n').length;
}

function checkAssetCalls(projectDir, tslFiles) {
  const errors = [];
  const unsupported = /\.(jpe?g|gif|webp|bmp|ico|avif|svg|mp3|ogg|flac|m4a|aac|mp4|webm|mov|ttf|otf|woff2?|json|txt|html?|css|js|zip)$/i;
  for (const file of tslFiles) {
    const source = fs.readFileSync(file, 'utf8');
    const rel = path.relative(projectDir, file).replace(/\\/g, '/');
    const patterns = [
      { re: /\bimage\s*\(/g, allow: ['.png'], label: 'image()' },
      { re: /\baudio\s*\.\s*(?:play|stop|unload)\s*\(/g, allow: ['.wav'], label: 'audio' },
      { re: /\bpreload\s*\(/g, allow: ['.png', '.wav'], label: 'preload()' },
      { re: /\bunload\s*\(/g, allow: ['.png', '.wav'], label: 'unload()' },
    ];
    for (const { re, allow, label } of patterns) {
      let match;
      while ((match = re.exec(source))) {
        let i = match.index + match[0].length;
        let depth = 1;
        let quote = null;
        while (i < source.length && depth > 0) {
          const ch = source[i];
          if (quote) {
            if (ch === '\\') i++;
            else if (ch === quote) quote = null;
          } else if (ch === '"' || ch === "'") {
            quote = ch;
          } else if (ch === '(') {
            depth++;
          } else if (ch === ')') {
            depth--;
          }
          i++;
        }
        const callText = source.slice(match.index, i);
        const literalRe = /(["'])((?:\\.|(?!\1)[^\\])*)\1/g;
        let lit;
        while ((lit = literalRe.exec(callText))) {
          const value = lit[2].replace(/\\/g, '');
          const ext = path.extname(value).toLowerCase();
          if (!ext) continue;
          if (unsupported.test(value) || !allow.includes(ext)) {
            errors.push(`${rel}:${lineOf(source, match.index)}: ${label} only supports ${allow.join(' / ')}, found ${value}`);
          }
        }
      }
    }
  }
  return errors;
}

function inspectProjectAssets(projectDir, tslFiles, config) {
  const isExcluded = createBuildFilter(projectDir, config);
  const warnings = [];
  const unsupported = [];
  const allowedAssets = [];
  const legacy = [];
  const tslText = tslFiles.map(f => fs.readFileSync(f, 'utf8')).join('\n');
  for (const folder of ['TME', 'TSL']) {
    if (fs.existsSync(path.join(projectDir, folder))) {
      warnings.push(`Skipping legacy engine folder: ${folder}/`);
    }
  }
  for (const file of projectFiles(projectDir, config)) {
    const rel = path.relative(projectDir, file).replace(/\\/g, '/');
    if (file.endsWith('.tsl') || rel === '.tmeconfig') continue;
    if (isExcluded(file)) continue;
    // Sound Tool work files (raw clips and .tmsong) and tool project data
    // stay in the project and are never copied into dist/.
    if (rel === 'sound' || rel.startsWith('sound/') || /\.tmsong$/i.test(rel)) continue;
    const ext = path.extname(file).toLowerCase();
    if (ext === '.png' || ext === '.wav') {
      const header = fs.readFileSync(file).subarray(0, 12);
      if (ext === '.png') {
        const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        if (header.length < 8 || !header.subarray(0, 8).equals(sig)) {
          throw new Error(`${rel}: file extension is .png but the PNG signature is missing`);
        }
      } else if (header.length < 12 || header.toString('ascii', 0, 4) !== 'RIFF' ||
                 header.toString('ascii', 8, 12) !== 'WAVE') {
        throw new Error(`${rel}: file extension is .wav but the RIFF/WAVE header is missing`);
      }
      allowedAssets.push(file);
    } else if (/\.(pixel|tileset|tilemap)\.json$/.test(rel)) {
      continue; // tool project data is hidden from Explorer and never copied to dist
    } else if (['.html', '.css', '.js', '.mjs', '.cjs'].includes(ext)) {
      legacy.push(rel);
      warnings.push(`Skipping legacy web file: ${rel}`);
    } else {
      unsupported.push(rel);
    }
  }
  for (const rel of unsupported) {
    const base = path.basename(rel);
    if (tslText.includes(rel) || tslText.includes(base)) {
      const source = tslFiles.find(f => {
        const text = fs.readFileSync(f, 'utf8');
        return text.includes(rel) || text.includes(base);
      });
      const text = source ? fs.readFileSync(source, 'utf8') : '';
      const index = Math.max(text.indexOf(rel), text.indexOf(base));
      const where = source ? path.relative(projectDir, source).replace(/\\/g, '/') + ':' + (index >= 0 ? lineOf(text, index) : 1) : rel;
      throw new Error(`${where}: unsupported asset type (only .png and .wav are allowed): ${rel}`);
    }
    warnings.push(`Skipping unsupported file: ${rel}`);
  }
  for (const message of warnings) console.warn('warning: ' + message);
  return { allowedAssets, warnings };
}

function validateTSL() {
  if (!fs.existsSync(TSL_DIR)) {
    throw new Error(
      'Bundled TSL compiler is missing at ' + TSL_DIR + '. Restore the TSL folder beside TME from the TMG installation.'
    );
  }

  if (!fs.existsSync(TSL_CLI)) {
    throw new Error('TSL CLI not found at TSL/src/cli.js');
  }
}

function findTSLFiles(projectDir, config = loadBuildConfig(projectDir)) {
  const tslFiles = [];
  const isExcluded = createBuildFilter(projectDir, config);

  function scan(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (isExcluded(fullPath)) continue;

      if (entry.isDirectory()) {
        if (['node_modules', 'dist'].includes(entry.name) || entry.name.startsWith('.')) {
          continue;
        }

        scan(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.tsl')) {
        tslFiles.push(fullPath);
      }
    }
  }

  scan(projectDir);

  return tslFiles;
}

function invokeTSL(projectDir, config = loadBuildConfig(projectDir)) {
  const distDir = path.join(projectDir, 'dist');

  // Clean dist/ before building
  if (fs.existsSync(distDir)) {
    fs.rmSync(distDir, { recursive: true, force: true });
  }

  fs.mkdirSync(distDir, { recursive: true });

  const tslFiles = findTSLFiles(projectDir, config);

  if (tslFiles.length === 0) {
    throw new Error('No .tsl files found in project.');
  }

  const outputFiles = [];

  for (const tslPath of tslFiles) {
    const relativePath = path.relative(projectDir, tslPath);

    const relativeDir = path.dirname(relativePath);

    const baseName = path.basename(tslPath, '.tsl');

    const outputDir =
      relativeDir === '.'
        ? distDir
        : path.join(distDir, relativeDir);

    const outputPath = path.join(outputDir, `${baseName}.js`);

    fs.mkdirSync(outputDir, { recursive: true });

    console.log(`Building ${relativePath} -> ${path.relative(projectDir, outputPath)}`);

    try {
      execFileSync(
        process.execPath,
        [TSL_CLI, 'build', tslPath, '-o', outputPath],
        {
          stdio: 'inherit',
          cwd: TME_ROOT,
          // The whole project is validated once in buildProject(); avoid
          // re-validating each file in isolation where cross-file public
          // functions would look undefined.
          env: { ...process.env, TSL_PROJECT_VALIDATED: '1' }
        }
      );
    } catch (err) {
      throw new Error(
        `TSL compilation failed for ${relativePath}: ${err.message}`
      );
    }

    if (!fs.existsSync(outputPath)) {
      throw new Error(
        `TSL build succeeded but output file not found: ${outputPath}`
      );
    }

    outputFiles.push(outputPath);
  }

  return outputFiles;
}

function updateGameImports(projectDir, tslFiles) {
  const distDir = path.join(projectDir, 'dist');
  const gameJsPath = path.join(distDir, 'game.js');

  if (!fs.existsSync(gameJsPath)) return;

  const otherTslFiles = tslFiles.filter(filename =>
    path.resolve(filename) !== path.resolve(projectDir, 'game.tsl'));
  if (otherTslFiles.length === 0) return;

  const gameJs = fs.readFileSync(gameJsPath, 'utf-8');
  // Native modules evaluate once per URL, even if already imported by game.js.
  // No source parser/bundler is needed to discover or rewrite those imports.
  const newImports = otherTslFiles.map(filename => {
    const relative = path.relative(projectDir, filename).slice(0, -4) + '.js';
    return `import(${JSON.stringify('./' + relative.split(path.sep).join('/'))});\n`;
  }).join('');

  if (newImports) {
    const updatedJs = gameJs + `\n${newImports}`;
    fs.writeFileSync(gameJsPath, updatedJs, 'utf-8');
    console.log(`Added ${newImports.split('\n').filter(l => l).length} import(s) to game.js`);
  }
}

function copyUserFiles(projectDir, tslFiles, config = loadBuildConfig(projectDir)) {
  const isExcluded = createBuildFilter(projectDir, config);
  const distDir = path.join(projectDir, 'dist');
  const templateDir = path.join(TME_ROOT, 'tme', 'templates', 'web');
  fs.mkdirSync(distDir, { recursive: true });

  const fontDir = path.join(templateDir, '_font');
  if (!fs.existsSync(path.join(fontDir, 'kanit.js')) ||
      !fs.existsSync(path.join(fontDir, 'kanit.png'))) {
    throw new Error('_font is missing; run from the TMG repository: python3 tools/bake_font.py');
  }

  const indexTemplate = fs.readFileSync(path.join(templateDir, 'index.html'), 'utf8');
  fs.writeFileSync(
    path.join(distDir, 'index.html'),
    indexTemplate.replace(/\{\{TITLE\}\}/g, escapeHtml(gameTitle(projectDir, config))),
    'utf8'
  );
  fs.copyFileSync(path.join(templateDir, 'style.css'), path.join(distDir, 'style.css'));

  fs.cpSync(fontDir, path.join(distDir, '_font'), { recursive: true, force: true });

  for (const srcPath of projectFiles(projectDir, config)) {
    if (isExcluded(srcPath)) continue;
    const ext = path.extname(srcPath).toLowerCase();
    if (ext !== '.png' && ext !== '.wav') continue;
    const relative = path.relative(projectDir, srcPath);
    const relPosix = relative.split(path.sep).join('/');
    if (relPosix === 'sound' || relPosix.startsWith('sound/')) continue;
    if (/\.tmsong$/i.test(relPosix)) continue;
    const destPath = path.join(distDir, relative);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(srcPath, destPath);
  }

  updateGameImports(projectDir, tslFiles);
}

async function packageRuntime(projectDir, compiledFiles = []) {
  const distDir = path.join(projectDir, 'dist');

  fs.mkdirSync(distDir, { recursive: true });

  const tmeSrcDir = path.join(TME_ROOT, 'tme', 'src');

  const runtimeFiles = [
    {
      src: path.join(tmeSrcDir, 'temf', 'runtime.js'),
      dest: 'temf.js'
    },
    {
      src: path.join(tmeSrcDir, 'temf', 'runtime-webgpu.js'),
      dest: 'temf-webgpu.js'
    },
    {
      src: path.join(tmeSrcDir, 'temf', 'runtime-webgl.js'),
      dest: 'temf-webgl.js'
    }
  ];

  const output = compactRuntime(distDir, runtimeFiles, compiledFiles);
  console.log(`Compacted ${output.files} JavaScript files: ${output.beforeBytes} → ${output.afterBytes} bytes.`);
  console.log('Output: native JavaScript modules (no encryption or VM).');
}

function verifyBuildOutput(projectDir, config = loadBuildConfig(projectDir), compiledFiles = []) {
  const distDir = path.join(projectDir, 'dist');
  const missing = [];
  for (const filename of REQUIRED_DIST_FILES) {
    if (!fs.existsSync(path.join(distDir, filename))) missing.push(filename);
  }
  if (missing.length > 0) {
    throw new Error(
      `Build output incomplete. Missing required files: ${missing.join(', ')}`
    );
  }

  const allowedCompiled = new Set(compiledFiles.map(file => path.resolve(file)));
  const rootAllowed = new Set(['index.html', 'style.css', 'temf.js', 'temf-webgpu.js', 'temf-webgl.js']);
  function checkDir(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      const rel = path.relative(distDir, fullPath).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        if (rel === '_font') continue;
        checkDir(fullPath);
        continue;
      }
      if (entry.isSymbolicLink()) throw new Error(`Build output contains a symbolic link: ${rel}`);
      const ext = path.extname(entry.name).toLowerCase();
      if (rel.startsWith('_font/')) continue;
      if (rootAllowed.has(rel)) continue;
      if (ext === '.png' || ext === '.wav') continue;
      if (ext === '.js' && allowedCompiled.has(path.resolve(fullPath))) continue;
      throw new Error(`Unexpected build output: ${rel}`);
    }
  }
  checkDir(distDir);
  return true;
}

async function buildProject(projectDir) {
  projectDir = path.resolve(projectDir);
  console.log('TME Build Program starting...');

  validateTSL();
  console.log('TSL repository validated.');

  validateProject(projectDir);
  console.log('Project validated.');

  const config = loadBuildConfig(projectDir);
  if (config.exclude.length) console.log('Excluded paths: ' + config.exclude.join(', '));
  console.log('Searching for .tsl files...');

  const tslFiles = findTSLFiles(path.resolve(projectDir), config).sort();
  if (tslFiles.length === 0) {
    throw new Error('No .tsl files found in project.');
  }
  console.log(`Found ${tslFiles.length} .tsl file(s).`);

  const validation = strict.validateProject(path.resolve(projectDir), { files: tslFiles });
  if (!validation.ok) {
    throw new Error('TSL validation failed:\n' + strict.formatErrors(validation.errors));
  }

  const callErrors = checkAssetCalls(projectDir, tslFiles);
  if (callErrors.length) throw new Error(callErrors.join('\n'));
  try {
    inspectProjectAssets(projectDir, tslFiles, config);

    console.log('Invoking TSL...');
    const compiledFiles = invokeTSL(projectDir, config);
    console.log('TSL compilation successful.');

    console.log('Copying user files...');
    copyUserFiles(projectDir, tslFiles, config);

    console.log('Copying runtime and compacting JavaScript...');
    await packageRuntime(projectDir, compiledFiles);

    console.log('Verifying build output...');
    verifyBuildOutput(projectDir, config, compiledFiles);
    console.log('Build output verified.');
  } catch (error) {
    // Do not leave an incomplete build after compilation or copying fails.
    fs.rmSync(path.join(projectDir, 'dist'), { recursive: true, force: true });
    throw error;
  }

  console.log('Build complete. Output: dist/');
}

module.exports = {
  buildProject,
  validateProject,
  validateTSL,
  findTSLFiles,
  invokeTSL,
  copyUserFiles,
  updateGameImports,
  packageRuntime,
  verifyBuildOutput,
  checkAssetCalls,
  inspectProjectAssets,
  REQUIRED_DIST_FILES
};
