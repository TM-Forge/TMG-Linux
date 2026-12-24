'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { compactJavaScript } = require('./compact-javascript');
const { compactRuntimeShaders } = require('./compact-shaders');

function runtimeOwnerNotice(source) {
  const header = source.match(/^\s*\/\*([\s\S]*?)\*\//)?.[1];
  if (!header) throw new Error('Runtime owner header is missing.');
  const fields = header.split(/\r?\n/).map(line => line.replace(/^\s*\*?\s*/, '').trim())
    .filter(line => /^(?:TEMF\b|Copyright \(C\)|Date:)/.test(line));
  if (fields.length !== 3) throw new Error('Runtime header must contain its name, copyright and date.');
  return '/* ' + fields.join(' | ') + ' */';
}

// Keep the original native module layout. Chromium/the browser handles imports,
// exports and cycles itself; there is no application compiler or interpreter.
function compactRuntime(distDir, runtimeFiles, compiledFiles = []) {
  fs.mkdirSync(distDir, { recursive: true });
  for (const { src, dest } of runtimeFiles) fs.copyFileSync(src, path.join(distDir, dest));
  const engineFiles = new Set(runtimeFiles.map(({ dest }) => path.resolve(distDir, dest)));
  const generatedFiles = new Set(compiledFiles.map(filename => path.resolve(filename)));
  let files = 0, beforeBytes = 0, afterBytes = 0;
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const filename = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { visit(filename); continue; }
      if (!/\.[cm]?js$/.test(entry.name)) continue;
      const source = fs.readFileSync(filename, 'utf8');
      const engine = engineFiles.has(path.resolve(filename));
      const generated = generatedFiles.has(path.resolve(filename));
      const input = engine ? compactRuntimeShaders(source) : source;
      const code = compactJavaScript(input, { singleLine: engine || generated, generated, preserveNotices: false });
      const compacted = engine ? runtimeOwnerNotice(source) + code : code;
      // Tiny files and conservative fallback files can stay exactly as written.
      const output = engine || generated || Buffer.byteLength(compacted) < Buffer.byteLength(source) ? compacted : source;
      fs.writeFileSync(filename, output);
      fs.rmSync(filename + '.map', { force: true });
      files++; beforeBytes += Buffer.byteLength(source); afterBytes += Buffer.byteLength(output);
    }
  }
  visit(distDir);
  // Remove artifacts produced by the superseded bytecode/encryption build.
  for (const name of ['temf.wasm.gz', 'temf.LICENSE.txt']) fs.rmSync(path.join(distDir, name), { force: true });
  return { files, beforeBytes, afterBytes };
}
module.exports = { compactRuntime };
