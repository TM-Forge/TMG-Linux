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
const { execSync } = require('child_process');
const { compactRuntime } = require('./compact-runtime');
const { loadBuildConfig, createBuildFilter } = require('./build-config');

const TME_ROOT = path.resolve(__dirname, '..', '..', '..');
const TSL_DIR = path.join(TME_ROOT, '..', 'TSL');
const TSL_CLI = path.join(TSL_DIR, 'src', 'cli.js');

const REQUIRED_DIST_FILES = ['temf.js', 'temf-webgpu.js', 'temf-webgl.js', 'game.js', 'index.html', 'style.css'];

function validateProject(projectDir) {
  projectDir = path.resolve(projectDir);

  if (!fs.existsSync(projectDir)) {
    throw new Error(`Project directory not found: ${projectDir}`);
  }

  const indexPath = path.join(projectDir, 'index.html');

  if (!fs.existsSync(indexPath)) {
    throw new Error(`Missing required file: index.html`);
  }

  const html = fs.readFileSync(indexPath, 'utf-8');

  if (!/<canvas\s+id=["']game["']\s*>/.test(html)) {
    throw new Error(
      `index.html is missing the required game canvas: <canvas id="game"></canvas>`
    );
  }

  return { projectDir, indexPath };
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
      execSync(
        `node "${TSL_CLI}" build "${tslPath}" -o "${outputPath}"`,
        {
          stdio: 'inherit',
          cwd: TME_ROOT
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

  fs.mkdirSync(distDir, { recursive: true });

  const userFiles = ['index.html', 'style.css'];

  for (const filename of userFiles) {
    const srcPath = path.join(projectDir, filename);

    if (fs.existsSync(srcPath) && !isExcluded(srcPath)) {
      const destPath = path.join(distDir, filename);
      fs.copyFileSync(srcPath, destPath);
    }
  }

  // Copy other root-level files (images, fonts, etc.)
  const rootEntries = fs.readdirSync(projectDir, { withFileTypes: true });
  const excludedRootFiles = ['index.html', 'style.css'];

  for (const entry of rootEntries) {
    if (
      entry.isFile() &&
      !isExcluded(path.join(projectDir, entry.name)) &&
      !excludedRootFiles.includes(entry.name) &&
      !entry.name.endsWith('.tsl')
    ) {
      const srcPath = path.join(projectDir, entry.name);
      const destPath = path.join(distDir, entry.name);
      // Compiled TSL takes priority over an old JavaScript copy of that module.
      if (entry.name.endsWith('.js') && fs.existsSync(destPath)) continue;
      fs.copyFileSync(srcPath, destPath);
    }
  }

  updateGameImports(projectDir, tslFiles);

  function copyRecursive(src, dest) {
    const entries = fs.readdirSync(src, { withFileTypes: true });

    for (const entry of entries) {
      const srcPath = path.join(src, entry.name);
      if (isExcluded(srcPath)) continue;
      const destPath = path.join(dest, entry.name);

      if (entry.isDirectory()) {
        if (entry.name.startsWith('.')) continue;
        fs.mkdirSync(destPath, { recursive: true });
        copyRecursive(srcPath, destPath);
      } else if (
        entry.isFile() &&
        !['index.html', 'style.css'].includes(entry.name) &&
        !entry.name.endsWith('.tsl')
      ) {
        if (!entry.name.endsWith('.js') || !fs.existsSync(destPath)) {
          fs.copyFileSync(srcPath, destPath);
        }
      }
    }
  }

  const excludedDirs = ['node_modules', 'dist', 'TME', 'TSL'];

  const entries = fs.readdirSync(projectDir, { withFileTypes: true });

  for (const entry of entries) {
    if (
      entry.isDirectory() &&
      !entry.name.startsWith('.') &&
      !excludedDirs.includes(entry.name) &&
      !isExcluded(path.join(projectDir, entry.name))
    ) {
      const srcPath = path.join(projectDir, entry.name);
      const destPath = path.join(distDir, entry.name);

      fs.mkdirSync(destPath, { recursive: true });
      copyRecursive(srcPath, destPath);
    }
  }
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

function verifyBuildOutput(projectDir, config = loadBuildConfig(projectDir)) {
  const isExcluded = createBuildFilter(projectDir, config);
  const distDir = path.join(projectDir, 'dist');
  const missing = [];

  for (const filename of REQUIRED_DIST_FILES) {
    if (['index.html', 'style.css'].includes(filename) && isExcluded(path.join(projectDir, filename))) continue;
    const filePath = path.join(distDir, filename);

    if (!fs.existsSync(filePath)) {
      missing.push(filename);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Build output incomplete. Missing required files: ${missing.join(', ')}`
    );
  }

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

  const tslFiles = findTSLFiles(path.resolve(projectDir), config);

  console.log(`Found ${tslFiles.length} .tsl file(s).`);

  try {
    console.log('Invoking TSL...');
    const compiledFiles = invokeTSL(projectDir, config);
    console.log('TSL compilation successful.');

    console.log('Copying user files...');
    copyUserFiles(projectDir, tslFiles, config);

    console.log('Copying runtime and compacting JavaScript...');
    await packageRuntime(projectDir, compiledFiles);

    console.log('Verifying build output...');
    verifyBuildOutput(projectDir, config);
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
  REQUIRED_DIST_FILES
};
