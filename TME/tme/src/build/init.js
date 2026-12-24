#!/usr/bin/env node

/**
 * TME Init Program
 * 
 * Copyright (C) 2026 Time And Time Studio
 * 
 * 
 * Date: 20/09/2026
 */

'use strict';

const path = require('path');
const fs = require('fs');

const TME_ROOT = path.resolve(__dirname, '..', '..', '..');

function checkTSL() {
  const tslDir = path.join(TME_ROOT, '..', 'TSL');
  if (!fs.existsSync(path.join(tslDir, 'src', 'cli.js'))) {
    throw new Error('Bundled TSL is missing. Place the TSL folder beside TME/ (../TSL/src/cli.js).');
  }
}

async function initProject(projectDir) {
  projectDir = path.resolve(projectDir);

  if (!fs.existsSync(projectDir)) {
    fs.mkdirSync(projectDir, { recursive: true });
  }

  checkTSL();

  const files = {
    '.tmeconfig': fs.readFileSync(path.join(TME_ROOT, 'tme', 'templates', '.tmeconfig'), 'utf8'),
    'game.tsl': `function update(dt):
  pass

function draw():
  pass

fps(60)
setGame({update: update, draw: draw})`,
    'index.html': `<!doctype html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>My Game</title>
    <link rel="stylesheet" href="./style.css">
</head>
<body>
    <canvas id="game"></canvas>

    <script type="module" src="./temf.js"></script>
</body>
</html>
`,
    'style.css': `html, body {
    margin: 0;
    width: 100%;
    height: 100%;
}

body {
    overflow: hidden;
    background: #87CEEB;
}

#game {
    display: block;
    width: 100vw;
    height: 100vh;
}
`
  };

  const conflicts = [];
  for (const filename of Object.keys(files)) {
    const filepath = path.join(projectDir, filename);
    if (fs.existsSync(filepath)) {
      conflicts.push(filename);
    }
  }

  if (conflicts.length > 0) {
    throw new Error(`Cannot initialize: files already exist: ${conflicts.join(', ')}`);
  }

  for (const [filename, content] of Object.entries(files)) {
    const filepath = path.join(projectDir, filename);
    fs.writeFileSync(filepath, content, 'utf-8');
  }

  console.log(`Initialized TME project in: ${projectDir}`);
  console.log('Created: game.tsl, index.html, style.css, .tmeconfig');
}

module.exports = { initProject };
