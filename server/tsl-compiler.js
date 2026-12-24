// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const fs = require('fs');
const path = require('path');

const tslModuleCache = new Map(); // projectPath -> { tslPath, tslModule }

function findTSLPath(projectPath) {
  const tslPath = path.join(projectPath, 'TSL', 'src');
  return fs.existsSync(path.join(tslPath, 'lexer.js')) ? tslPath : null;
}

function loadTSLCompiler(projectPath) {
  const normalized = path.resolve(projectPath);
  const cached = tslModuleCache.get(normalized);
  // Re-resolve every time: the project may have been created/updated since.
  const tslPath = findTSLPath(projectPath);
  if (!tslPath) {
    tslModuleCache.delete(normalized);
    throw new Error('TSL compiler not found');
  }
  if (cached && cached.tslPath === tslPath) return cached.tslModule;

  try {
    // Bust require cache for project-local compiler files so TSL updates
    // Local engine copies take effect without restarting the studio.
    for (const mod of ['lexer', 'parser', 'validator', 'generator', 'ast']) {
      try {
        const resolved = require.resolve(path.join(tslPath, mod));
        delete require.cache[resolved];
      } catch (e) { /* ignore */ }
    }
    const lexer = require(path.join(tslPath, 'lexer'));
    const parser = require(path.join(tslPath, 'parser'));
    const validator = require(path.join(tslPath, 'validator'));
    const generator = require(path.join(tslPath, 'generator'));
    const ast = require(path.join(tslPath, 'ast'));
    const errors = require(path.join(tslPath, 'errors'));

    const tslModule = {
      tokenize: lexer.tokenize,
      createParser: parser.createParser,
      createValidator: validator.createValidator,
      createGenerator: generator.createGenerator,
      Program: ast.Program,
      formatDiagnostic: errors.formatDiagnostic
    };

    tslModuleCache.set(normalized, { tslPath, tslModule });
    return tslModule;
  } catch (err) {
    throw new Error('Failed to load TSL compiler: ' + err.message);
  }
}

function compileTSL(projectPath, source, filename) {
  const tsl = loadTSLCompiler(projectPath);
  
  const tokens = tsl.tokenize(source, filename);
  const parser = tsl.createParser(tokens, source, filename);
  const body = parser.parseStatements();
  const ast = tsl.Program(body, { line: 1, column: 0, endLine: 1, endColumn: 0 });

  const validator = tsl.createValidator(source, filename);
  validator.validate(ast);

  const generator = tsl.createGenerator(source, filename);
  const jsCode = generator.generate(ast);

  return { ast, jsCode };
}

function getDiagnostics(projectPath, source, filename) {
  const diagnostics = [];
  let ast = null;
  let tsl = null;
  try { tsl = loadTSLCompiler(projectPath); } catch { /* ignore */ }

  const knownCandidates = [
    'getCanvasSize', 'drawRect', 'drawCircle', 'drawText', 'drawImage', 'clear',
    'key', 'mouse', 'audio', 'print', 'wait', 'listThreads', 'createThread',
    'send', 'stopThread', 'daw', 'self', 'update', 'draw', 'sqrt', 'abs', 'floor',
    'ceil', 'round', 'min', 'max', 'sin', 'cos', 'tan', 'random', 'PI',
  ];

  try {
    const result = compileTSL(projectPath, source, filename);
    ast = result.ast;
  } catch (err) {
    if (tsl && typeof tsl.formatDiagnostic === 'function') {
      const diag = tsl.formatDiagnostic(err, source, knownCandidates);
      if (!diag.file && filename) diag.file = filename;
      diagnostics.push(diag);
    } else if (err && err.errorType) {
      diagnostics.push({
        type: 'error',
        code: err.code || 'TSL000',
        file: err.filename || filename || 'main.tsl',
        message: err.message,
        hint: err.hint || '',
        line: err.line || 1,
        column: err.column || 0,
        sourceLine: err.sourceLine || ''
      });
    } else {
      diagnostics.push({
        type: 'error',
        message: err.message || 'Unknown error',
        line: 1,
        column: 0
      });
    }
  }

  if (ast) {
    const declared = new Set();
    const used = new Map();

    const builtins = new Set([
      'print', 'range', 'append', 'length', 'keys', 'values',
      'type', 'str', 'int', 'float', 'bool', 'input'
    ]);
    const keywords = new Set([
      'set', 'if', 'else', 'for', 'in', 'while', 'function', 'public',
      'return', 'break', 'continue', 'pass', 'true', 'false', 'null',
      'and', 'or', 'not'
    ]);
    const globals = new Set([
      'key', 'mouse', 'touch', 'rect', 'image', 'getCanvasSize',
      'audio', 'preload', 'checkpreload', 'preloadfailed', 'unload',
      'setGame', 'fps', 'requestFullscreen', 'exitFullscreen',
      'setFullscreenCallback', 'hasTabSwitched', 'time',
      'update', 'draw'
    ]);

    function collectDeclarations(node) {
      if (!node || !node.type) return;
      switch (node.type) {
        case 'SetStatement':
          if (node.left && node.left.name) declared.add(node.left.name);
          break;
        case 'FunctionDeclaration':
          if (node.name) declared.add(node.name);
          if (node.parameters) {
            for (const p of node.parameters) {
              if (p.name) declared.add(p.name);
            }
          }
          break;
        case 'ForStatement':
          if (node.variable && node.variable.name) declared.add(node.variable.name);
          break;
      }
      for (const key of Object.keys(node)) {
        if (key === 'type' || key === 'location') continue;
        const val = node[key];
        if (Array.isArray(val)) {
          for (const child of val) {
            if (child && typeof child === 'object' && child.type) collectDeclarations(child);
          }
        } else if (val && typeof val === 'object' && val.type) {
          collectDeclarations(val);
        }
      }
    }

    function collectUsages(node) {
      if (!node || !node.type) return;
      switch (node.type) {
        case 'Identifier':
          if (node.name && !declared.has(node.name) && !builtins.has(node.name) && !keywords.has(node.name) && !globals.has(node.name)) {
            if (!used.has(node.name)) used.set(node.name, node);
          }
          break;
        case 'Assignment':
          collectUsages(node.left);
          collectUsages(node.right);
          return;
        case 'SetStatement':
          collectUsages(node.right);
          return;
        case 'MemberExpression':
          collectUsages(node.object);
          return;
        case 'CallExpression':
          collectUsages(node.callee);
          for (const arg of (node.arguments || [])) collectUsages(arg);
          return;
        case 'ReturnStatement':
          if (node.argument) collectUsages(node.argument);
          return;
        case 'IfStatement':
          collectUsages(node.condition);
          for (const s of (node.consequent || [])) collectUsages(s);
          if (node.alternate) for (const s of node.alternate) collectUsages(s);
          return;
        case 'WhileStatement':
          collectUsages(node.condition);
          for (const s of (node.body || [])) collectUsages(s);
          return;
        case 'ForStatement':
          if (node.iterable) collectUsages(node.iterable);
          for (const s of (node.body || [])) collectUsages(s);
          return;
        case 'FunctionDeclaration':
          for (const s of (node.body || [])) collectUsages(s);
          return;
        case 'BinaryExpression':
          collectUsages(node.left);
          collectUsages(node.right);
          return;
        case 'UnaryExpression':
          collectUsages(node.argument);
          return;
        case 'ArrayExpression':
          for (const el of (node.elements || [])) collectUsages(el);
          return;
        case 'ObjectExpression':
          for (const prop of (node.properties || [])) {
            collectUsages(prop.key);
            collectUsages(prop.value);
          }
          return;
        case 'ArrayAccess':
          collectUsages(node.object);
          collectUsages(node.index);
          return;
        case 'ExpressionStatement':
          collectUsages(node.expression);
          return;
        case 'Program':
          for (const s of (node.body || [])) collectUsages(s);
          return;
      }
    }

    collectDeclarations(ast);
    collectUsages(ast);

    for (const [name, node] of used) {
      const loc = node.location || {};
      const lines = source.split('\n');
      const sourceLine = (loc.line && lines[loc.line - 1]) ? lines[loc.line - 1] : '';
      diagnostics.push({
        type: 'error',
        message: 'Undefined variable: ' + name,
        line: loc.line || 1,
        column: loc.column || 0,
        sourceLine: sourceLine
      });
    }
  }

  return diagnostics;
}

module.exports = { compileTSL, getDiagnostics, findTSLPath };
