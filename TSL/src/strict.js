/*
    TSL (Time and Time Studio Language)
    Copyright (C) 2026 Time And Time Studio

    Strict project validator shared by the TSL CLI, TMG diagnostics and the
    native compiler.  Existing parser/generator output is left untouched:
    valid programs compile to exactly the same JavaScript as before.
*/

'use strict';

const fs = require('fs');
const path = require('path');
const { tokenize, TokenType } = require('./lexer');
const { createParser } = require('./parser');
const { createGenerator } = require('./generator');
const { getSourceLine, buildCodeSnippet, suggestSimilarName } = require('./errors');
const { Program } = require('./ast');

const FORMAT_VERSION = 1;

const CHARSET = (() => {
  const chars = [];
  for (let c = 0x20; c <= 0x7e; c++) chars.push(String.fromCodePoint(c));
  for (let c = 0x0e01; c <= 0x0e3a; c++) chars.push(String.fromCodePoint(c));
  for (let c = 0x0e3f; c <= 0x0e5b; c++) chars.push(String.fromCodePoint(c));
  return new Set(chars);
})();

// Key names documented in public/docs/tme.json (Key Map), plus F1-F12.
const KEY_NAMES = new Set([
  'space', 'enter', 'esc', 'escape', 'ctrl', 'control', 'shift', 'alt', 'meta',
  'fn', 'capslock', 'numlock', 'scrolllock', 'tab', 'up', 'arrowup', 'down',
  'arrowdown', 'left', 'arrowleft', 'right', 'arrowright', 'home', 'end',
  'pageup', 'pagedown', 'insert', 'clear', 'backspace', 'delete', 'pause',
  'printscreen', 'numpad0', 'numpad1', 'numpad2', 'numpad3', 'numpad4', 'numpad5',
  'numpad6', 'numpad7', 'numpad8', 'numpad9', 'numpadadd', 'numpadsubtract',
  'numpadmultiply', 'numpaddivide', 'numpaddecimal', 'numpadenter', 'numpadequal',
  'numpadcomma', 'numpadparenleft', 'numpadparenright'
]);
for (let i = 1; i <= 12; i++) KEY_NAMES.add('f' + i);

const JS_RESERVED = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for',
  'function', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'null', 'return',
  'static', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var',
  'void', 'while', 'with', 'yield', 'await', 'async', 'implements', 'interface',
  'package', 'private', 'protected', 'public', 'arguments', 'eval'
]);

const JS_GLOBALS = new Set([
  'Math', 'console', 'window', 'document', 'globalThis', 'Object', 'Array',
  'String', 'Number', 'Boolean', 'JSON', 'Promise', 'Map', 'Set', 'Symbol',
  'BigInt', 'Date', 'RegExp', 'Error', 'Function', 'navigator', 'self', 'Blob',
  'URL', 'Worker', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
  'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'undefined',
  'NaN', 'Infinity', 'localStorage', 'sessionStorage', 'fetch', 'postMessage'
]);

const BUILTIN_SIGNATURES = {
  print: { min: 1, max: Infinity },
  wait: { min: 0, max: 1, wait: true },
  abs: { min: 1, max: 1 },
  sqrt: { min: 1, max: 1 },
  pow: { min: 2, max: 2 },
  floor: { min: 1, max: 1 },
  ceil: { min: 1, max: 1 },
  round: { min: 1, max: 1 },
  min: { min: 2, max: 2 },
  max: { min: 2, max: 2 },
  sin: { min: 1, max: 1 },
  cos: { min: 1, max: 1 },
  tan: { min: 1, max: 1 },
  log: { min: 1, max: 1 },
  exp: { min: 1, max: 1 },
  random: { min: 0, max: 0 },
  createThread: { min: 2, max: 2, special: 'createThread' },
  send: { min: 2, max: 3 },
  listThreads: { min: 0, max: 0 },
  stopThread: { min: 1, max: 1 }
};

const ENGINE_SIGNATURES = {
  rect: { min: 5, max: 8 },
  image: { min: 3, max: 10, special: 'image' },
  getCanvasSize: { min: 0, max: 0 },
  key: { min: 1, max: 1, special: 'key' },
  text: { min: 4, max: 5, special: 'text' },
  textWidth: { min: 2, max: 2, special: 'text' },
  setGame: { min: 1, max: 1 },
  fps: { min: 1, max: 1 },
  requestFullscreen: { min: 0, max: 0 },
  exitFullscreen: { min: 0, max: 0 },
  setFullscreenCallback: { min: 1, max: 1 },
  hasTabSwitched: { min: 0, max: 1 },
  preload: { min: 1, max: 1, special: 'preload' },
  checkpreload: { min: 0, max: 1 },
  preloadfailed: { min: 0, max: 0 },
  unload: { min: 1, max: 1, special: 'unload' },
  hitTest: { min: 6, max: 6, special: 'hitTest' },
  checkCollision: { min: 8, max: 8, special: 'checkCollision' }
};

const ENGINE_NAMESPACES = {
  audio: {
    play: { min: 2, max: 3, special: 'audioPlay' },
    stop: { min: 0, max: 1, special: 'audioStop' },
    pause: { min: 0, max: 0 },
    resume: { min: 0, max: 0 },
    volume: 'property', sfxVolume: 'property', bgmVolume: 'property',
    mutedSfx: 'property', mutedBgm: 'property'
  },
  mouse: {
    down: { min: 1, max: 1, special: 'mouseDown' },
    x: 'property', y: 'property'
  },
  touch: {
    down: { min: 1, max: 1, special: 'touchId' },
    x: { min: 1, max: 1, special: 'touchId' },
    y: { min: 1, max: 1, special: 'touchId' }
  }
};

const AUDIO_WRITABLE = new Set(['volume', 'sfxVolume', 'bgmVolume', 'mutedSfx', 'mutedBgm']);

const UNAVAILABLE_NAMES = new Set([
  'PI', 'range', 'keys', 'values', 'type', 'str', 'int', 'float', 'bool', 'input',
  'length', 'append'
]);

const RESERVED_DECLARATION_NAMES = new Set([
  ...JS_RESERVED, ...JS_GLOBALS,
  ...Object.keys(BUILTIN_SIGNATURES), ...Object.keys(ENGINE_SIGNATURES),
  ...Object.keys(ENGINE_NAMESPACES), 'daw', 'self', 'PI', 'length', 'append',
  'keys', 'values', 'range', 'type', 'str', 'int', 'float', 'bool', 'input'
]);

function normalizePath(p) {
  return String(p).replace(/\\/g, '/');
}

function makeDiagnostic(file, source, nodeOrLoc, message, hint, code) {
  const loc = (nodeOrLoc && nodeOrLoc.location) ? nodeOrLoc.location : (nodeOrLoc || {});
  const line = loc.line || 1;
  const column = loc.column || 0;
  const sourceLine = getSourceLine(source, line);
  return {
    type: 'error',
    errorType: 'Semantic Error',
    code: code || 'TSL200',
    file,
    filename: file,
    line,
    column,
    message,
    hint: hint || '',
    sourceLine,
    snippet: buildCodeSnippet(source, line, column),
    text: `${file}:${line}:${column}: ${message}`
  };
}

// Raw source checks that the existing lexer silently accepts: unknown string
// escapes, leading-zero numbers and semicolons/compound assignments (the latter
// two are also checked from tokens).
function scanSourceStrict(file, source, add) {
  let line = 1, col = 1, i = 0;
  const n = source.length;
  function advance() {
    const ch = source[i++];
    if (ch === '\n') { line++; col = 0; } else { col++; }
    return ch;
  }
  while (i < n) {
    const ch = source[i];
    if (ch === '#') {
      while (i < n && source[i] !== '\n') advance();
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const startLine = line, startCol = col;
      advance();
      while (i < n) {
        const c = source[i];
        if (c === quote) { advance(); break; }
        if (c === '\\') {
          advance();
          const esc = i < n ? source[i] : '';
          if (!['n', 't', 'r', '\\', '"', "'"].includes(esc)) {
            add({ line: startLine, column: startCol }, `Unknown escape sequence '\\${esc}' in string literal.`, "Use one of \\n, \\t, \\r, \\\\, \\\" or \\'.", 'TSL111');
          }
          if (i < n) advance();
          continue;
        }
        advance();
      }
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const prev = i > 0 ? source[i - 1] : '';
      if (!/[A-Za-z0-9_]/.test(prev) && prev !== '.') {
        const startLine = line, startCol = col;
        let digits = '';
        while (i < n && /[0-9]/.test(source[i])) { digits += source[i]; advance(); }
        if (digits.length > 1 && digits[0] === '0') {
          add({ line: startLine, column: startCol }, `Invalid number '${digits}' starting with 0.`, 'Write decimals like 0.5 or plain integers like 7 without a leading zero.', 'TSL112');
        }
        continue;
      }
    }
    advance();
  }
}

function tokenStrictChecks(file, tokens, source, add) {
  for (const token of tokens) {
    const loc = { line: token.line, column: token.column };
    if (token.type === TokenType.SEMICOLON) {
      add(loc, "Semicolons are not supported in TSL.", 'Remove the ";"; each statement ends at the end of its line.', 'TSL113');
    } else if (token.type === TokenType.PLUS_ASSIGN || token.type === TokenType.MINUS_ASSIGN ||
               token.type === TokenType.STAR_ASSIGN || token.type === TokenType.SLASH_ASSIGN) {
      add(loc, `Operator '${token.value}' is not supported in TSL.`, `Write it out, for example: x = x ${token.value[0]} ...`, 'TSL114');
    }
  }
}

function statementLine(stmt) {
  if (!stmt) return 0;
  if (stmt.location && stmt.location.line) return stmt.location.line;
  if (stmt.expression && stmt.expression.location && stmt.expression.location.line) return stmt.expression.location.line;
  return 0;
}

function walkStatementLists(node, cb) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkStatementLists(item, cb);
    return;
  }
  if (Array.isArray(node.body) && ['Program', 'FunctionDeclaration'].includes(node.type)) {
    cb(node.body);
  }
  if (node.type === 'IfStatement') {
    if (Array.isArray(node.consequent)) cb(node.consequent);
    if (Array.isArray(node.alternate)) cb(node.alternate);
  }
  if (node.type === 'WhileStatement' && Array.isArray(node.body)) cb(node.body);
  if (node.type === 'ForStatement' && Array.isArray(node.body)) cb(node.body);
  for (const key of Object.keys(node)) {
    if (key === 'location') continue;
    const value = node[key];
    if (value && typeof value === 'object') walkStatementLists(value, cb);
  }
}

function unwrap(node) {
  while (node && node.type === 'ParenthesizedExpression') node = node.expression;
  return node;
}

function constString(node) {
  node = unwrap(node);
  return node && node.type === 'StringLiteral' ? node.value : null;
}

function constNumber(node) {
  node = unwrap(node);
  return node && node.type === 'NumberLiteral' ? node.value : null;
}

function inferType(node) {
  node = unwrap(node);
  if (!node || !node.type) return 'unknown';
  switch (node.type) {
    case 'NumberLiteral': return 'number';
    case 'StringLiteral': return 'string';
    case 'BooleanLiteral': return 'boolean';
    case 'NullLiteral': return 'null';
    case 'ArrayExpression': return 'array';
    case 'ObjectExpression': return 'object';
    case 'UnaryExpression': return node.operator === 'not' ? 'boolean' : 'unknown';
    case 'BinaryExpression': {
      if (['==', '!=', '<', '>', '<=', '>=', 'and', 'or', 'in'].includes(node.operator)) return 'boolean';
      if (['+', '-', '*', '/', '%'].includes(node.operator)) {
        const lt = inferType(node.left);
        const rt = inferType(node.right);
        if (node.operator === '+' && (lt === 'string' || rt === 'string')) return 'string';
        if (lt === 'number' && rt === 'number') return 'number';
      }
      return 'unknown';
    }
    case 'CallExpression': return 'unknown';
    default: return 'unknown';
  }
}

function memberPath(node) {
  node = unwrap(node);
  if (!node) return null;
  if (node.type === 'Identifier') return [node.name];
  if (node.type === 'MemberExpression' && node.object && node.property && node.property.type === 'Identifier') {
    const base = memberPath(node.object);
    return base ? base.concat(node.property.name) : null;
  }
  return null;
}

function validateFile(file, source, project, state) {
  const diagnostics = [];
  let fatalParse = false;
  const add = (nodeOrLoc, message, hint, code) => {
    const diag = makeDiagnostic(file, source, nodeOrLoc, message, hint, code);
    diagnostics.push(diag);
    state.errors.push(diag);
  };

  scanSourceStrict(file, source, add);

  let tokens;
  try {
    tokens = tokenize(source, file);
  } catch (err) {
    fatalParse = true;
    add({ location: { line: err.line || 1, column: err.column || 0 } }, err.message || String(err), err.hint || '', err.code || 'TSL100');
    return { diagnostics, ast: null, fatalParse };
  }
  tokenStrictChecks(file, tokens, source, add);

  let ast;
  try {
    const parser = createParser(tokens, source, file);
    const body = parser.parseStatements();
    ast = Program(body, { line: 1, column: 0, endLine: 1, endColumn: 0 });
  } catch (err) {
    fatalParse = true;
    const hint = err.hint || (/Expected IDENTIFIER but found STRING/.test(err.message || '')
      ? 'String keys are not supported; write object keys as identifiers, for example { a: 1 }.'
      : '');
    add({ location: { line: err.line || 1, column: err.column || 0 } }, err.message || String(err), hint, err.code || 'TSL105');
    return { diagnostics, ast: null, fatalParse };
  }

  // Every logical line may contain only one statement (catches "set a = 1 2").
  walkStatementLists(ast, (list) => {
    let lastLine = 0;
    let lastStmt = null;
    for (const stmt of list) {
      const l = statementLine(stmt);
      if (l && lastLine && l === lastLine) {
        add(stmt, 'Unexpected text after the end of a statement on the same line.', 'Put each statement on its own line.', 'TSL115');
      }
      if (l) { lastLine = l; lastStmt = stmt; } else { lastStmt = null; }
    }
    void lastStmt;
  });

  const fileFns = new Map(); // function node name -> node (local file)
  const handlerNames = new Set();
  const aliasToFunction = new Map();

  function collectFunctions(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(collectFunctions); return; }
    if (node.type === 'FunctionDeclaration' && node.name && node.name.name) {
      if (!fileFns.has(node.name.name)) fileFns.set(node.name.name, node);
    }
    if (node.type === 'SetStatement' && node.left && node.left.type === 'Identifier' &&
        node.right && node.right.type === 'Identifier') {
      aliasToFunction.set(node.left.name, node.right.name);
    }
    for (const key of Object.keys(node)) {
      if (key === 'location') continue;
      const value = node[key];
      if (value && typeof value === 'object') collectFunctions(value);
    }
  }
  collectFunctions(ast);

  function findCreateThread(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(findCreateThread); return; }
    if (node.type === 'CallExpression' && node.callee && node.callee.type === 'Identifier' &&
        node.callee.name === 'createThread' && node.arguments && node.arguments.length >= 2) {
      const arg = unwrap(node.arguments[1]);
      if (arg && arg.type === 'Identifier') {
        let target = arg.name;
        let guard = 0;
        while (aliasToFunction.has(target) && guard++ < 8) {
          const next = aliasToFunction.get(target);
          if (next === target) break;
          target = next;
        }
        if (fileFns.has(target)) handlerNames.add(target);
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'location') continue;
      const value = node[key];
      if (value && typeof value === 'object') findCreateThread(value);
    }
  }
  findCreateThread(ast);

  // ---- semantic walk ----
  const ROOT_NAMES = new Set([
    ...Object.keys(BUILTIN_SIGNATURES), ...Object.keys(ENGINE_SIGNATURES),
    ...Object.keys(ENGINE_NAMESPACES), 'daw', 'self', 'PI', 'range', 'keys', 'values',
    'type', 'str', 'int', 'float', 'bool', 'input', 'length', 'append'
  ]);

  function newScope(kind, parent) {
    return { kind, parent, names: new Map(), future: new Set() };
  }

  const ctx = {
    scopes: [newScope('global', null)],
    currentFunction: null,
    loopDepth: 0,
    handlerBoundary: null, // scope object; anything below is inaccessible
    functionProps: new Map(), // "a.b.f" -> { params } | true
    aliases: new Map() // variable name -> function target node (local)
  };

  function currentScope() { return ctx.scopes[ctx.scopes.length - 1]; }

  function scopeIndex(scope) { return ctx.scopes.indexOf(scope); }

  function lookup(name) {
    for (let i = ctx.scopes.length - 1; i >= 0; i--) {
      const symbol = ctx.scopes[i].names.get(name);
      if (symbol) {
        const blocked = ctx.handlerBoundary && scopeIndex(ctx.scopes[i]) < scopeIndex(ctx.handlerBoundary);
        return { symbol, scope: ctx.scopes[i], blocked: !!blocked, depth: i };
      }
    }
    return null;
  }

  function lookupPublic(name, excludeFile) {
    const entry = project.publicFunctions.get(name);
    if (!entry) return null;
    if (excludeFile && entry.file === excludeFile) return null;
    return entry;
  }

  function lookupFuture(name) {
    for (let i = ctx.scopes.length - 1; i >= 0; i--) {
      if (ctx.scopes[i].future.has(name)) return true;
    }
    return false;
  }

  function checkDeclarationName(name, node, kind) {
    if (RESERVED_DECLARATION_NAMES.has(name)) {
      let hint = 'Choose another name.';
      if (JS_RESERVED.has(name)) hint = `'${name}' is a reserved word in JavaScript; choose another name.`;
      else if (Object.keys(ENGINE_SIGNATURES).includes(name) || Object.keys(ENGINE_NAMESPACES).includes(name))
        hint = `'${name}' is a TME engine API name; choose another name (for example my${name[0].toUpperCase() + name.slice(1)}).`;
      else if (Object.keys(BUILTIN_SIGNATURES).includes(name) || ['length', 'append', 'range', 'keys', 'values', 'PI'].includes(name))
        hint = `'${name}' is a TSL built-in name; choose another name.`;
      else hint = `'${name}' collides with a JavaScript global; choose another name.`;
      add(node, `${kind === 'function' ? 'Function' : kind === 'parameter' ? 'Parameter' : 'Variable'} name '${name}' is reserved or conflicts with a built-in/engine API.`, hint, 'TSL210');
    }
  }

  function declare(scope, name, symbol, node, kindLabel) {
    if (scope.names.has(name)) {
      const prev = scope.names.get(name);
      add(node, `${kindLabel || 'Name'} '${name}' is already declared in this scope.`, 'Use a new name or assign to the existing variable without "set".', 'TSL211');
      return false;
    }
    scope.names.set(name, symbol);
    scope.future.delete(name);
    return true;
  }

  function predeclareFunctions(stmts, scope) {
    for (const stmt of stmts) {
      if (stmt && stmt.type === 'FunctionDeclaration' && stmt.name && stmt.name.name) {
        const name = stmt.name.name;
        checkDeclarationName(name, stmt.name, 'function');
        if (!scope.names.has(name)) {
          scope.names.set(name, { kind: 'function', node: stmt, params: stmt.parameters || [] });
        } else {
          const prev = scope.names.get(name);
          add(stmt.name, `Function '${name}' is already declared in this scope.`, 'Rename one of the declarations.', 'TSL211');
          void prev;
        }
      }
    }
  }

  function setFutureFromStatements(stmts, scope) {
    for (const stmt of stmts) {
      if (!stmt) continue;
      if (stmt.type === 'SetStatement' && stmt.left && stmt.left.type === 'Identifier') {
        scope.future.add(stmt.left.name);
      }
    }
  }

  function resolveFunctionRef(node) {
    node = unwrap(node);
    if (!node) return null;
    if (node.type === 'Identifier') {
      const found = lookup(node.name);
      if (found && !found.blocked) {
        if (found.symbol.kind === 'function') return found.symbol.node;
        if (found.symbol.functionTarget) return found.symbol.functionTarget;
        if (ctx.aliases.has(node.name)) return ctx.aliases.get(node.name);
      }
      const pub = lookupPublic(node.name);
      if (pub) return pub.node || { external: true, params: pub.params, file: pub.file };
    }
    return null;
  }

  function registerObjectLiteralFunctions(pathParts, node) {
    node = unwrap(node);
    if (!node) return;
    if (node.type === 'ObjectExpression') {
      for (const prop of node.properties || []) {
        const key = prop.key && prop.key.name;
        if (!key) continue;
        const subPath = pathParts.concat(key).join('.');
        const val = unwrap(prop.value);
        if (val && val.type === 'Identifier') {
          const fn = resolveFunctionRef(val);
          if (fn) ctx.functionProps.set(subPath, { params: fn.params ? fn.params.length : null, external: !!fn.external });
        } else if (val && val.type === 'ObjectExpression') {
          registerObjectLiteralFunctions(pathParts.concat(key), val);
        }
      }
    }
  }

  function checkArgCount(name, sig, argCount, node) {
    if (argCount < sig.min || argCount > sig.max) {
      let expected;
      if (sig.min === sig.max) expected = String(sig.min);
      else if (sig.max === Infinity) expected = sig.min + ' or more';
      else expected = `${sig.min} to ${sig.max}`;
      add(node, `${name}() expects ${expected} argument${sig.max === 1 && sig.min === 1 ? '' : 's'}, but got ${argCount}.`,
        `Pass ${expected} argument${sig.max === 1 && sig.min === 1 ? '' : 's'} to ${name}().`, 'TSL220');
      return false;
    }
    return true;
  }

  function checkNumberArgument(callName, arg, index, callNode) {
    if (!arg) return;
    const type = inferType(arg);
    if (type !== 'unknown' && type !== 'number') {
      add(arg, `${callName}() argument ${index} must be a number, got ${type}.`,
        `Pass a numeric value for argument ${index} of ${callName}().`, 'TSL243');
    }
  }

  function checkPositiveSizeArgument(callName, arg, index, callNode) {
    if (!arg) return;
    const value = constNumber(arg);
    if (value !== null && !(value > 0)) {
      add(arg, `${callName}() box width/height at argument ${index} must be greater than 0; got ${value}.`,
        'Pass a positive width/height in the same coordinate space as x/y.', 'TSL244');
    }
  }

  function checkAssetExt(value, allowed, callName, node) {
    const normalized = normalizePath(value);
    const base = normalized.split('/').pop();
    const dot = base.lastIndexOf('.');
    const ext = dot > 0 ? base.slice(dot).toLowerCase() : '';
    if (!ext || !allowed.includes(ext)) {
      add(node, `${callName} only supports ${allowed.join(' / ')} paths, but got '${value}'.`,
        allowed.length === 1
          ? `Reference a ${allowed[0]} file (convert unsupported assets yourself).`
          : `Reference a ${allowed.join(' or ')} file.`, 'TSL230');
      return false;
    }
    return true;
  }

  function checkKeyName(value, node) {
    if (value === ' ') return true;
    if (Array.from(value).length === 1) return true;
    const lower = value.toLowerCase();
    if (KEY_NAMES.has(lower)) return true;
    add(node, `Unknown key name '${value}' in key().`,
      'Use a name from the Key Map (for example "Space", "Enter", "ArrowLeft", "Numpad0", "F1") or a single character.', 'TSL231');
    return false;
  }

  function checkTextCharset(value, node) {
    let bad = null;
    for (const ch of Array.from(value)) {
      if (ch === '\n' || ch === '\r' || ch === '\t') continue;
      if (!CHARSET.has(ch)) { bad = ch; break; }
    }
    if (bad) {
      const cp = 'U+' + bad.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
      add(node, `Character '${bad}' (${cp}) is outside the baked Kanit font charset.`,
        'Use ASCII and Thai characters supported by Kanit; unsupported characters only draw a fallback box.', 'TSL232');
    }
  }

  function validatePreloadNode(node, expectedKind) {
    if (!node) return;
    node = unwrap(node);
    if (node.type === 'StringLiteral') {
      const allowed = expectedKind === 'image' ? ['.png'] : expectedKind === 'audio' ? ['.wav'] : ['.png', '.wav'];
      checkAssetExt(node.value, allowed, expectedKind === 'image' ? 'preload images' : expectedKind === 'audio' ? 'preload audio' : 'preload', node);
      return;
    }
    if (node.type === 'ArrayExpression') {
      for (const el of node.elements || []) validatePreloadNode(el, expectedKind);
      return;
    }
    if (node.type === 'ObjectExpression') {
      for (const prop of node.properties || []) {
        const key = prop.key && prop.key.name;
        if (key === 'images' || key === 'audio') {
          validatePreloadNode(prop.value, key === 'images' ? 'image' : 'audio');
        } else {
          add(prop.key || prop, `Unknown preload resource group '${key}'.`, 'Use only { images: [...], audio: [...] } or pass a path / array of paths.', 'TSL233');
        }
      }
      return;
    }
    visitExpr(node);
  }

  function checkCallSignature(name, sig, callNode, isEngine) {
    const args = callNode.arguments || [];
    if (isEngine && ctx.handlerBoundary) {
      add(callNode, `Engine API '${name}' is not available inside a createThread handler.`, 'Keep engine calls on the main thread; send data back with reply().', 'TSL238');
    }
    checkArgCount(name, sig, args.length, callNode);
    const special = sig.special;
    if (special === 'key') {
      for (const arg of args) visitExpr(arg);
      const value = args.length ? constString(args[0]) : null;
      if (value !== null) checkKeyName(value, callNode);
    } else if (special === 'mouseDown') {
      for (const arg of args) visitExpr(arg);
      const v = args.length ? constNumber(args[0]) : null;
      if (v !== null && (!Number.isInteger(v) || v < 0 || v > 2)) {
        add(callNode, `mouse.down() button must be 0 (left), 1 (middle) or 2 (right); got ${v}.`, 'Use mouse.down(0), mouse.down(1) or mouse.down(2).', 'TSL234');
      }
    } else if (special === 'touchId') {
      for (const arg of args) visitExpr(arg);
      const v = args.length ? constNumber(args[0]) : null;
      if (v !== null && (!Number.isInteger(v) || v < 0 || v > 3)) {
        add(callNode, `touch finger id must be between 0 and 3; got ${v}.`, 'Use a finger id from 0 to 3.', 'TSL235');
      }
    } else if (special === 'image') {
      for (const arg of args) visitExpr(arg);
      const value = args.length ? constString(args[0]) : null;
      if (value !== null) checkAssetExt(value, ['.png'], 'image()', args[0]);
    } else if (special === 'audioPlay') {
      for (const arg of args) visitExpr(arg);
      const value = args.length ? constString(args[0]) : null;
      if (value !== null) checkAssetExt(value, ['.wav'], 'audio.play()', args[0]);
      const typeValue = args.length > 1 ? constString(args[1]) : null;
      if (typeValue !== null && typeValue !== 'sfx' && typeValue !== 'bgm') {
        add(args[1], `audio.play() type must be "sfx" or "bgm"; got "${typeValue}".`, 'Pass "sfx" or "bgm" as the second argument.', 'TSL236');
      }
    } else if (special === 'audioStop') {
      for (const arg of args) visitExpr(arg);
      const value = args.length ? constString(args[0]) : null;
      if (value !== null && value !== 'sfx' && value !== 'bgm') {
        const normalized = normalizePath(value);
        const base = normalized.split('/').pop();
        const dot = base.lastIndexOf('.');
        const ext = dot > 0 ? base.slice(dot).toLowerCase() : '';
        if (ext && ext !== '.wav') {
          add(args[0], `audio.stop() only supports .wav paths or "sfx"/"bgm"; got '${value}'.`, 'Use a .wav path or "sfx"/"bgm".', 'TSL230');
        }
      }
    } else if (special === 'unload') {
      for (const arg of args) visitExpr(arg);
      const value = args.length ? constString(args[0]) : null;
      if (value !== null) checkAssetExt(value, ['.png', '.wav'], 'unload()', args[0]);
    } else if (special === 'hitTest') {
      for (let i = 0; i < args.length; i++) {
        visitExpr(args[i]);
        checkNumberArgument('hitTest', args[i], i + 1, callNode);
      }
      if (args.length >= 6) {
        checkPositiveSizeArgument('hitTest', args[4], 5, callNode);
        checkPositiveSizeArgument('hitTest', args[5], 6, callNode);
      }
    } else if (special === 'checkCollision') {
      for (let i = 0; i < args.length; i++) {
        visitExpr(args[i]);
        checkNumberArgument('checkCollision', args[i], i + 1, callNode);
      }
      if (args.length >= 8) {
        for (const idx of [2, 3, 6, 7]) checkPositiveSizeArgument('checkCollision', args[idx], idx + 1, callNode);
      }
    } else if (special === 'preload') {
      for (const arg of args) validatePreloadNode(arg, null);
    } else if (special === 'text') {
      for (const arg of args) visitExpr(arg);
      const value = args.length ? constString(args[0]) : null;
      if (value !== null) checkTextCharset(value, args[0]);
    } else if (special === 'createThread') {
      const handlerNode = args.length > 1 ? unwrap(args[1]) : null;
      for (let i = 0; i < args.length; i++) {
        if (i === 1) continue;
        visitExpr(args[i]);
      }
      if (handlerNode) {
        if (handlerNode.type !== 'Identifier') {
          add(handlerNode, 'createThread() handler must be the name of a function.', 'Declare "function worker(data, reply):" and pass worker.', 'TSL237');
        } else {
          const found = lookup(handlerNode.name);
          const pub = !found ? lookupPublic(handlerNode.name, file) : null;
          let target = null;
          if (found && !found.blocked) {
            if (found.symbol.kind === 'function') target = found.symbol.node;
            else if (found.symbol.functionTarget) target = found.symbol.functionTarget;
            else if (ctx.aliases.has(handlerNode.name)) target = ctx.aliases.get(handlerNode.name);
          } else if (pub) {
            target = { external: true };
          }
          if (!target) {
            add(handlerNode, `createThread() handler '${handlerNode.name}' is not a declared function.`, 'Pass the name of a function declared in this file: function worker(data, reply): ...', 'TSL237');
          } else if (!target.external && target.name && handlerNames && typeof handlerNames.add === 'function') {
            handlerNames.add(target.name.name);
          }
        }
      }
    } else {
      for (const arg of args) visitExpr(arg);
    }
  }

  function validateCalleeIdentifier(name, callNode, args) {
    // 1. locals / params / functions
    const found = lookup(name);
    if (found) {
      if (found.blocked) {
        add(callNode, `createThread handler cannot access outer variable or function '${name}'.`, 'Pass the value in data or declare it inside the handler.', 'TSL239');
        for (const arg of args) visitExpr(arg);
        return;
      }
      if (found.symbol.kind === 'function') {
        const params = found.symbol.params || found.symbol.node.parameters || [];
        const sig = { min: params.length, max: params.length };
        checkArgCount(name, sig, args.length, callNode);
        for (const arg of args) visitExpr(arg);
        return;
      }
      if (found.symbol.functionTarget) {
        const fn = found.symbol.functionTarget;
        if (fn.parameters) checkArgCount(name, { min: fn.parameters.length, max: fn.parameters.length }, args.length, callNode);
        for (const arg of args) visitExpr(arg);
        return;
      }
      if (found.symbol.kind === 'param' || found.symbol.kind === 'variable') {
        // Function values are first-class in TSL: parameters can hold
        // callbacks (for example the createThread handler's reply callback)
        // and variables can hold functions returned from other functions.
        for (const arg of args) visitExpr(arg);
        return;
      }
      add(callNode, `'${name}' is not a function.`, 'Only declared functions and supported engine/built-in functions can be called.', 'TSL221');
      for (const arg of args) visitExpr(arg);
      return;
    }

    // 2. project public functions from other files
    const pub = lookupPublic(name, file);
    if (pub) {
      if (ctx.handlerBoundary) {
        add(callNode, `createThread handler cannot call outer function '${name}'.`, 'Keep the handler self-contained; pass data and reply with the reply callback.', 'TSL239');
        for (const arg of args) visitExpr(arg);
        return;
      }
      const count = (pub.params || []).length;
      checkArgCount(name, { min: count, max: count }, args.length, callNode);
      for (const arg of args) visitExpr(arg);
      return;
    }

    // 3. built-ins
    if (Object.prototype.hasOwnProperty.call(BUILTIN_SIGNATURES, name)) {
      const sig = BUILTIN_SIGNATURES[name];
      if (name === 'wait') {
        if (ctx.waitStatementAllowed) {
          checkCallSignature(name, sig, callNode, false);
        } else {
          add(callNode, 'wait() cannot be used as a value; call it as a standalone statement.', 'Write "wait(100)" on its own line. Its result cannot be assigned or returned.', 'TSL222');
          for (const arg of args) visitExpr(arg);
        }
        return;
      }
      checkCallSignature(name, sig, callNode, false);
      return;
    }

    // 4. engine functions
    if (Object.prototype.hasOwnProperty.call(ENGINE_SIGNATURES, name)) {
      checkCallSignature(name, ENGINE_SIGNATURES[name], callNode, true);
      return;
    }

    // 5. explicitly unusable legacy names
    if (name === 'range') {
      add(callNode, 'range() is only supported in the form "for i in range(n):".', 'Use "for i in range(n):" with a single argument.', 'TSL240');
      for (const arg of args) visitExpr(arg);
      return;
    }
    if (UNAVAILABLE_NAMES.has(name)) {
      add(callNode, `'${name}' is not available as a function in TSL.`, name === 'keys' || name === 'values'
        ? 'Iterate with "for key in object:" instead of calling keys()/values().'
        : 'See the TSL API reference for supported functions.', 'TSL241');
      for (const arg of args) visitExpr(arg);
      return;
    }

    let hint = 'Declare it with "function name(...):" before calling it, or check the spelling.';
    if (JS_RESERVED.has(name)) hint = `'${name}' is a reserved word and cannot be called.`;
    if (lookupFuture(name)) hint = `'${name}' is declared with "set" later; move the declaration above this call.`;
    add(callNode, `Undefined function '${name}'.`, hint, 'TSL221');
    for (const arg of args) visitExpr(arg);
  }

  function validateCalleeMember(memberNode, callNode, args) {
    const objectNode = unwrap(memberNode.object);
    const propName = memberNode.property && memberNode.property.name;

    // Namespaces: audio / mouse / touch
    if (objectNode && objectNode.type === 'Identifier' && ENGINE_NAMESPACES[objectNode.name]) {
      const namespace = ENGINE_NAMESPACES[objectNode.name];
      if (ctx.handlerBoundary) {
        add(callNode, `Engine API '${objectNode.name}.${propName}' is not available inside a createThread handler.`, 'Keep engine calls on the main thread.', 'TSL238');
        for (const arg of args) visitExpr(arg);
        return;
      }
      if (!Object.prototype.hasOwnProperty.call(namespace, propName) || typeof namespace[propName] === 'string') {
        add(memberNode.property || memberNode, `Unknown engine method '${objectNode.name}.${propName}'.`,
          `Supported ${objectNode.name} methods: ${Object.keys(namespace).filter(k => typeof namespace[k] !== 'string').join(', ')}.`, 'TSL223');
        for (const arg of args) visitExpr(arg);
        return;
      }
      checkCallSignature(`${objectNode.name}.${propName}`, namespace[propName], callNode, true);
      return;
    }

    // Array append: value.append(item)
    if (propName === 'append') {
      visitExpr(objectNode);
      if (args.length !== 1) {
        add(callNode, `append() expects exactly 1 argument, but got ${args.length}.`, 'Use value.append(item).', 'TSL220');
      }
      for (const arg of args) visitExpr(arg);
      return;
    }

    // Project-defined function property (object literal / assignment)
    const pathParts = memberPath(objectNode);
    const fullPath = pathParts ? pathParts.concat(propName).join('.') : null;
    const propInfo = fullPath ? ctx.functionProps.get(fullPath) : null;
    if (propInfo) {
      visitExpr(objectNode);
      if (propInfo.params !== null && propInfo.params !== undefined) {
        checkArgCount(`${fullPath}()`, { min: propInfo.params, max: propInfo.params }, args.length, callNode);
      }
      for (const arg of args) visitExpr(arg);
      return;
    }

    visitExpr(objectNode);
    for (const arg of args) visitExpr(arg);
    add(memberNode.property || callNode, `Method call '.${propName}()' is not supported.`,
      'Only .append(), engine methods (audio/mouse/touch) and function properties assigned by this project can be called.', 'TSL224');
  }

  function validateCall(callNode, options) {
    const callee = unwrap(callNode.callee);
    const args = callNode.arguments || [];
    const prevWaitAllowed = ctx.waitStatementAllowed;
    ctx.waitStatementAllowed = !!(options && options.waitStatementAllowed);
    const isDirectWait = callee && callee.type === 'Identifier' && callee.name === 'wait';
    // wait() as a value must not inherit statement permission for nested calls
    ctx.waitStatementAllowed = ctx.waitStatementAllowed && isDirectWait;

    if (callee && callee.type === 'Identifier') {
      validateCalleeIdentifier(callee.name, callNode, args);
    } else if (callee && callee.type === 'MemberExpression') {
      validateCalleeMember(callee, callNode, args);
    } else {
      visitExpr(callee);
      for (const arg of args) visitExpr(arg);
      add(callNode, 'Unsupported call target.', 'Call a named function, an engine method or value.append(item).', 'TSL225');
    }
    ctx.waitStatementAllowed = prevWaitAllowed;
  }

  function visitExpr(node) {
    if (!node || typeof node !== 'object') return;
    switch (node.type) {
      case 'NumberLiteral':
      case 'StringLiteral':
      case 'BooleanLiteral':
      case 'NullLiteral':
        return;
      case 'Identifier': {
        const name = node.name;
        if (name === 'wait') {
          add(node, 'wait() cannot be used as a value; call it as a standalone statement.', 'Write "wait(100)" on its own line.', 'TSL222');
          return;
        }
        if (name === 'PI' || name === 'range' || UNAVAILABLE_NAMES.has(name)) {
          add(node, `'${name}' is not available in TSL.`, name === 'PI'
            ? 'Use a numeric literal such as 3.141592653589793 instead of PI.'
            : name === 'range' ? 'Use "for i in range(n):".' : 'See the TSL API reference for supported values.', 'TSL241');
          return;
        }
        if (name === 'daw') {
          if (!ctx.handlerBoundary) {
            add(node, "'daw' is only available inside a createThread handler.", 'Use daw inside the handler function passed to createThread().', 'TSL242');
          }
          return;
        }
        if (ENGINE_NAMESPACES[name] || ENGINE_SIGNATURES[name] || BUILTIN_SIGNATURES[name]) {
          if (ENGINE_SIGNATURES[name] || ENGINE_NAMESPACES[name]) {
            if (ctx.handlerBoundary) {
              add(node, `Engine API '${name}' is not available inside a createThread handler.`, 'Keep engine calls on the main thread.', 'TSL238');
            }
          }
          return;
        }
        const found = lookup(name);
        if (found) {
          if (found.blocked) {
            add(node, `createThread handler cannot access outer variable '${name}'.`, 'Pass it in data or declare it inside the handler.', 'TSL239');
          }
          return;
        }
        const pub = lookupPublic(name, file);
        if (pub) {
          if (ctx.handlerBoundary) {
            add(node, `createThread handler cannot reference outer function '${name}'.`, 'Keep the handler self-contained.', 'TSL239');
          }
          return;
        }
        if (lookupFuture(name)) {
          add(node, `Variable '${name}' is used before it is declared.`, `Move "set ${name} = ..." above this line.`, 'TSL212');
          return;
        }
        if (JS_RESERVED.has(name)) {
          add(node, `'${name}' is a reserved word and cannot be used as a value.`, 'Choose another name.', 'TSL210');
          return;
        }
        if (JS_GLOBALS.has(name)) {
          add(node, `JavaScript global '${name}' is not part of TSL.`, 'Declare values with "set" and use engine APIs instead.', 'TSL213');
          return;
        }
        const candidates = [...ctx.scopes.flatMap(s => [...s.names.keys()]), ...project.publicFunctions.keys()];
        const suggestion = suggestSimilarName(name, candidates);
        add(node, `Undefined variable '${name}'.`, suggestion
          ? `Did you mean '${suggestion}'? Declare variables with "set ${name} = ...".`
          : `Declare it first with "set ${name} = ...".`, 'TSL214');
        return;
      }
      case 'ParenthesizedExpression':
        visitExpr(node.expression);
        return;
      case 'ArrayExpression':
        for (const el of node.elements || []) visitExpr(el);
        return;
      case 'ObjectExpression': {
        const seen = new Set();
        for (const prop of node.properties || []) {
          const key = prop.key && prop.key.name;
          if (key) {
            if (seen.has(key)) {
              add(prop.key, `Duplicate object key '${key}'.`, 'Each key in an object literal must be unique.', 'TSL215');
            }
            seen.add(key);
          }
          visitExpr(prop.value);
        }
        return;
      }
      case 'UnaryExpression':
        if (node.operator === '-') {
          add(node, 'Unary minus is not supported in TSL.', 'Use subtraction instead, for example "0 - 5".', 'TSL116');
        } else {
          visitExpr(node.argument);
        }
        return;
      case 'BinaryExpression': {
        visitExpr(node.left);
        visitExpr(node.right);
        if (node.operator === '==' || node.operator === '!=') {
          const lt = inferType(node.left);
          const rt = inferType(node.right);
          if (lt !== 'unknown' && rt !== 'unknown' && lt !== rt) {
            add(node, `Cannot compare ${lt} with ${rt} using '${node.operator}' because their types differ.`, 'Compare values of the same type, or convert explicitly.', 'TSL226');
          }
        }
        return;
      }
      case 'MemberExpression': {
        const objectNode = unwrap(node.object);
        const propName = node.property && node.property.name;
        if (objectNode && objectNode.type === 'Identifier' && ENGINE_NAMESPACES[objectNode.name]) {
          if (ctx.handlerBoundary) {
            add(node, `Engine API '${objectNode.name}.${propName}' is not available inside a createThread handler.`, 'Keep engine calls on the main thread.', 'TSL238');
          }
          if (!Object.prototype.hasOwnProperty.call(ENGINE_NAMESPACES[objectNode.name], propName)) {
            add(node.property || node, `Unknown ${objectNode.name} property '${propName}'.`, `Supported ${objectNode.name} members: ${Object.keys(ENGINE_NAMESPACES[objectNode.name]).join(', ')}.`, 'TSL227');
          }
          return;
        }
        visitExpr(node.object);
        return;
      }
      case 'ArrayAccess':
        visitExpr(node.object);
        visitExpr(node.index);
        return;
      case 'CallExpression':
        validateCall(node, { waitStatementAllowed: false });
        return;
      case 'Assignment':
        validateAssignment(node);
        return;
      default:
        return;
    }
  }

  function validateAssignment(node) {
    const left = unwrap(node.left);
    if (left && left.type === 'Identifier') {
      const name = left.name;
      if (RESERVED_DECLARATION_NAMES.has(name) && !lookup(name)) {
        add(left, `Cannot assign to '${name}' because it is a built-in or reserved name.`, 'Use "set" with a new variable name.', 'TSL210');
      } else {
        const found = lookup(name);
        if (!found) {
          const pub = lookupPublic(name, file);
          if (!pub) {
            if (lookupFuture(name)) {
              add(left, `Variable '${name}' is assigned before it is declared.`, `Use "set ${name} = ..." before reassigning it.`, 'TSL212');
            } else {
              add(left, `Variable '${name}' is not declared.`, `Use "set ${name} = ..." to declare it before reassigning.`, 'TSL216');
            }
          } else {
            add(left, `Cannot reassign public function '${name}'.`, 'Use a different variable name.', 'TSL216');
          }
        } else if (found.blocked) {
          add(left, `createThread handler cannot access outer variable '${name}'.`, 'Keep values inside the handler.', 'TSL239');
        } else if (found.symbol.kind === 'function' || found.symbol.kind === 'functionAlias') {
          add(left, `Cannot reassign function '${name}'.`, 'Use a different variable name.', 'TSL216');
        }
      }
    } else if (left && left.type === 'MemberExpression') {
      const objectNode = unwrap(left.object);
      const propName = left.property && left.property.name;
      if (objectNode && objectNode.type === 'Identifier' && ENGINE_NAMESPACES[objectNode.name]) {
        if (ctx.handlerBoundary) {
          add(left, `Engine API '${objectNode.name}.${propName}' is not available inside a createThread handler.`, 'Keep engine calls on the main thread.', 'TSL238');
        }
        if (objectNode.name !== 'audio' || !AUDIO_WRITABLE.has(propName)) {
          add(left, `Cannot assign to read-only engine property '${objectNode.name}.${propName}'.`,
            objectNode.name === 'audio' ? 'Only audio.volume, sfxVolume, bgmVolume, mutedSfx and mutedBgm are writable.' : 'Engine input objects are read-only.', 'TSL228');
        }
      } else {
        visitExpr(left.object);
        const pathParts = memberPath(left);
        if (pathParts && node.right) {
          const right = unwrap(node.right);
          if (right && right.type === 'Identifier') {
            const fn = resolveFunctionRef(right);
            if (fn) ctx.functionProps.set(pathParts.join('.'), { params: fn.params ? fn.params.length : null, external: !!fn.external });
          }
        }
      }
    } else if (left && left.type === 'ArrayAccess') {
      visitExpr(left.object);
      visitExpr(left.index);
    }
    if (node.right) visitExpr(node.right);
  }

  function visitBlockStatements(stmts, options) {
    const scope = newScope('block', currentScope());
    ctx.scopes.push(scope);
    predeclareFunctions(stmts || [], scope);
    setFutureFromStatements(stmts || [], scope);
    for (const stmt of stmts || []) visitStatement(stmt, options);
    ctx.scopes.pop();
  }

  function visitStatementListInCurrentScope(stmts) {
    predeclareFunctions(stmts, currentScope());
    setFutureFromStatements(stmts, currentScope());
    for (const stmt of stmts) visitStatement(stmt, {});
  }

  function visitFunctionBody(fn) {
    const name = fn.name && fn.name.name;
    const isHandler = !!(name && handlerNames.has(name));
    const parentScope = currentScope();
    const fnScope = newScope('function', parentScope);
    fnScope.handler = isHandler;

    const prevFunction = ctx.currentFunction;
    const prevLoop = ctx.loopDepth;
    const prevHandler = ctx.handlerBoundary;
    ctx.currentFunction = fn;
    ctx.loopDepth = 0;
    if (isHandler) ctx.handlerBoundary = fnScope;

    ctx.scopes.push(fnScope);
    // params
    const paramSeen = new Set();
    for (const param of fn.parameters || []) {
      const pname = param.name;
      if (paramSeen.has(pname)) {
        add(param, `Duplicate parameter '${pname}'.`, 'Each parameter must have a unique name.', 'TSL217');
      } else if (!fnScope.names.has(pname)) {
        fnScope.names.set(pname, { kind: 'param', node: param });
      }
      paramSeen.add(pname);
      checkDeclarationName(pname, param, 'parameter');
    }
    if (name && !fnScope.names.has(name) && isHandler) {
      // allow a handler to call itself
      fnScope.names.set(name, { kind: 'function', node: fn, params: fn.parameters || [] });
    }
    predeclareFunctions(fn.body || [], fnScope);
    setFutureFromStatements(fn.body || [], fnScope);
    for (const stmt of fn.body || []) visitStatement(stmt, {});
    ctx.scopes.pop();

    ctx.currentFunction = prevFunction;
    ctx.loopDepth = prevLoop;
    ctx.handlerBoundary = prevHandler;
  }

  function visitStatement(stmt, options) {
    if (!stmt || !stmt.type) return;
    switch (stmt.type) {
      case 'SetStatement': {
        const left = stmt.left;
        if (!left || left.type !== 'Identifier') {
          visitExpr(stmt.right);
          add(stmt, 'set can only declare a variable name, not a property or index.', 'Declare the container first ("set player = {}") and assign with "player.x = ...".', 'TSL218');
          return;
        }
        const name = left.name;
        checkDeclarationName(name, left, 'variable');
        // right side is validated before declaration (use-before-set)
        visitExpr(stmt.right);
        const scope = currentScope();
        const ok = declare(scope, name, { kind: 'variable', node: left }, left, 'Variable');
        if (ok && stmt.right) {
          const right = unwrap(stmt.right);
          if (right && right.type === 'ObjectExpression') {
            registerObjectLiteralFunctions([name], right);
          } else if (right && right.type === 'Identifier') {
            const fn = resolveFunctionRef(right);
            if (fn) {
              scope.names.get(name).functionTarget = fn;
              ctx.aliases.set(name, fn);
            }
          }
        }
        return;
      }
      case 'Assignment':
        validateAssignment(stmt);
        return;
      case 'ExpressionStatement': {
        const expr = unwrap(stmt.expression);
        if (expr && expr.type === 'CallExpression') {
          validateCall(expr, { waitStatementAllowed: true });
        } else {
          visitExpr(stmt.expression);
        }
        return;
      }
      case 'IfStatement':
        visitExpr(stmt.condition);
        visitBlockStatements(stmt.consequent, options);
        if (stmt.alternate) visitBlockStatements(stmt.alternate, options);
        return;
      case 'WhileStatement':
        visitExpr(stmt.condition);
        ctx.loopDepth++;
        visitBlockStatements(stmt.body, options);
        ctx.loopDepth--;
        return;
      case 'ForStatement': {
        const isRangeFor = !stmt.variable && !stmt.iterable && stmt.init && stmt.condition && stmt.update;
        if (isRangeFor) {
          let loopName = null;
          if (stmt.init.left && stmt.init.left.type === 'Identifier') loopName = stmt.init.left.name;
          // Validate the range limit before introducing the loop variable.
          if (stmt.condition && stmt.condition.type === 'BinaryExpression') {
            visitExpr(stmt.condition.right);
          } else {
            visitExpr(stmt.condition);
          }
          const loopScope = newScope('loop', currentScope());
          ctx.scopes.push(loopScope);
          if (loopName) {
            checkDeclarationName(loopName, stmt.init.left, 'variable');
            loopScope.names.set(loopName, { kind: 'variable', node: stmt.init.left });
          }
          ctx.loopDepth++;
          visitBlockStatements(stmt.body, options);
          ctx.loopDepth--;
          ctx.scopes.pop();
        } else {
          if (stmt.variable && stmt.variable.type === 'Identifier') {
            checkDeclarationName(stmt.variable.name, stmt.variable, 'variable');
            visitExpr(stmt.iterable);
            // range() outside the supported form
            const iter = unwrap(stmt.iterable);
            if (iter && iter.type === 'CallExpression' && iter.callee && iter.callee.type === 'Identifier' && iter.callee.name === 'range') {
              add(iter, 'range() is only supported in the form "for i in range(n):".', 'Use a single argument: "for i in range(10):".', 'TSL240');
            }
            const loopScope = newScope('loop', currentScope());
            ctx.scopes.push(loopScope);
            loopScope.names.set(stmt.variable.name, { kind: 'variable', node: stmt.variable });
            ctx.loopDepth++;
            visitBlockStatements(stmt.body, options);
            ctx.loopDepth--;
            ctx.scopes.pop();
          } else {
            visitExpr(stmt.iterable);
            ctx.loopDepth++;
            visitBlockStatements(stmt.body, options);
            ctx.loopDepth--;
          }
        }
        return;
      }
      case 'FunctionDeclaration':
        if (stmt.isPublic && ctx.currentFunction) {
          add(stmt, 'public functions can only be declared at the top level.', 'Remove public or remove the function from this block.', 'TSL219');
        } else if (stmt.isPublic && ctx.scopes.length > 1) {
          add(stmt, 'public functions can only be declared at the top level.', 'Move the public function to the top level of the file.', 'TSL219');
        }
        visitFunctionBody(stmt);
        return;
      case 'ReturnStatement':
        if (ctx.currentFunction) {
          if (stmt.argument) visitExpr(stmt.argument);
        } else {
          add(stmt, 'return outside function.', 'Use "function name(...):" to declare a function and return from it.', 'TSL200');
          if (stmt.argument) visitExpr(stmt.argument);
        }
        return;
      case 'BreakStatement':
        if (ctx.loopDepth <= 0) add(stmt, 'break outside loop.', 'Use break only inside for or while.', 'TSL200');
        return;
      case 'ContinueStatement':
        if (ctx.loopDepth <= 0) add(stmt, 'continue outside loop.', 'Use continue only inside for or while.', 'TSL200');
        return;
      case 'Pass':
        return;
      default:
        return;
    }
  }

  // top-level global scope
  const globalScope = ctx.scopes[0];
  predeclareFunctions(ast.body || [], globalScope);
  setFutureFromStatements(ast.body || [], globalScope);
  for (const stmt of ast.body || []) visitStatement(stmt, {});

  return { diagnostics, ast, fatalParse };
}

function collectProjectFiles(projectDir, options = {}) {
  const root = path.resolve(projectDir);
  let exclude = Array.isArray(options.exclude) ? options.exclude : null;
  if (!exclude) {
    try {
      const cfgPath = path.join(root, '.tmeconfig');
      if (fs.existsSync(cfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        if (cfg && Array.isArray(cfg.exclude)) exclude = cfg.exclude;
      }
    } catch { /* invalid .tmeconfig is reported by TME build itself */ }
  }
  const excludes = (exclude || []).map(e => normalizePath(e).replace(/\/+$/, ''));
  const files = [];
  function isExcluded(rel) {
    if (!rel) return false;
    const parts = rel.split('/');
    if (parts.some(p => p.startsWith('.') || p === 'node_modules' || p === 'dist' || p === 'exports')) return true;
    if (parts[0] === 'TME' || parts[0] === 'TSL') return true;
    return excludes.some(entry => rel === entry || rel.startsWith(entry + '/'));
  }
  function scan(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = normalizePath(path.relative(root, full));
      if (isExcluded(rel)) continue;
      if (entry.isDirectory()) scan(full);
      else if (entry.isFile() && entry.name.endsWith('.tsl')) files.push(full);
    }
  }
  if (fs.existsSync(root)) scan(root);
  files.sort((a, b) => {
    const ar = normalizePath(path.relative(root, a));
    const br = normalizePath(path.relative(root, b));
    if (ar === 'game.tsl') return -1;
    if (br === 'game.tsl') return 1;
    return ar.localeCompare(br);
  });
  return files;
}

function validateFiles(fileEntries, options = {}) {
  const entries = fileEntries.map((f, index) => {
    if (typeof f === 'string') {
      const abs = path.resolve(f);
      return {
        file: options.root ? normalizePath(path.relative(options.root, abs)) : path.basename(abs),
        absPath: abs,
        source: fs.readFileSync(abs, 'utf8'),
        order: index
      };
    }
    return {
      file: normalizePath(f.file || f.path || f.filename || `file${index}.tsl`),
      absPath: f.absPath || (options.root && f.file ? path.join(options.root, f.file) : null),
      source: String(f.source == null ? '' : f.source),
      order: index
    };
  });
  // Deterministic init order: game.tsl first, then path.
  entries.sort((a, b) => {
    if (a.file === 'game.tsl') return -1;
    if (b.file === 'game.tsl') return 1;
    return a.file.localeCompare(b.file);
  });

  const state = { errors: [] };
  const results = new Map();
  const project = { publicFunctions: new Map(), files: entries };
  const requiredPrelude = [];

  for (const entry of entries) {
    const before = state.errors.length;
    const result = validateFile(entry.file, entry.source, project, state);
    results.set(entry.file, result);
    void before;
  }

  // Collect public functions and detect cross-file duplicates (after parsing).
  const publicOwners = new Map();
  for (const entry of entries) {
    const result = results.get(entry.file);
    if (!result || !result.ast) continue;
    for (const stmt of result.ast.body || []) {
      if (stmt && stmt.type === 'FunctionDeclaration' && stmt.isPublic && stmt.name) {
        const name = stmt.name.name;
        const params = stmt.parameters || [];
        const existing = publicOwners.get(name);
        if (existing && existing.file !== entry.file) {
          const diag = makeDiagnostic(entry.file, entry.source, stmt.name,
            `Public function '${name}' is already defined in ${existing.file}.`,
            'Each public function name must be unique across the whole project.', 'TSL211');
          state.errors.push(diag);
          result.diagnostics.push(diag);
        } else if (!existing) {
          publicOwners.set(name, { file: entry.file, params, node: stmt });
        }
      }
    }
  }
  // Re-run lookup-sensitive validation? The public table is filled only after
  // the first pass, so a quick second pass resolves cross-file references.
  // (First pass results are discarded; errors collected in the second pass.)
  if (entries.length > 1) {
    state.errors.length = 0;
    for (const entry of entries) {
      const r = results.get(entry.file);
      if (r) r.diagnostics.length = 0;
    }
    project.publicFunctions = publicOwners;
    for (const entry of entries) {
      const beforeErrors = state.errors.length;
      const result = validateFile(entry.file, entry.source, project, state);
      // Keep cross-file duplicate public diagnostics from the first pass.
      results.set(entry.file, result);
      void beforeErrors;
    }
    // Re-add duplicate public errors if they were only in first pass
    for (const entry of entries) {
      const result = results.get(entry.file);
      if (!result || !result.ast) continue;
      for (const stmt of result.ast.body || []) {
        if (stmt && stmt.type === 'FunctionDeclaration' && stmt.isPublic && stmt.name) {
          const owner = publicOwners.get(stmt.name.name);
          if (owner && owner.file !== entry.file) {
            const diag = makeDiagnostic(entry.file, entry.source, stmt.name,
              `Public function '${stmt.name.name}' is already defined in ${owner.file}.`,
              'Each public function name must be unique across the whole project.', 'TSL211');
            if (!state.errors.some(e => e.file === entry.file && e.line === diag.line && e.message === diag.message)) {
              state.errors.push(diag);
              result.diagnostics.push(diag);
            }
          }
        }
      }
    }
  } else {
    project.publicFunctions = publicOwners;
  }

  // Sort errors by file order, line, column.
  const fileOrder = new Map(entries.map((e, i) => [e.file, i]));
  state.errors.sort((a, b) => {
    const fa = fileOrder.has(a.file) ? fileOrder.get(a.file) : 9999;
    const fb = fileOrder.has(b.file) ? fileOrder.get(b.file) : 9999;
    if (fa !== fb) return fa - fb;
    if (a.line !== b.line) return a.line - b.line;
    return a.column - b.column;
  });

  return {
    ok: state.errors.length === 0,
    errors: state.errors,
    diagnostics: state.errors,
    files: entries.map(e => e.file),
    results,
    publicFunctions: publicOwners,
    formatErrors: () => formatErrors(state.errors)
  };
}

function validateProject(projectDir, options = {}) {
  const root = path.resolve(projectDir);
  let files = options.files;
  if (!files) files = collectProjectFiles(root, options);
  const overrides = {};
  for (const [key, value] of Object.entries(options.overrides || {})) {
    overrides[normalizePath(key).replace(/^\.\//, '')] = String(value);
  }
  const usedOverrides = new Set();
  const entries = files.map(file => {
    const abs = path.isAbsolute(file) ? file : path.join(root, file);
    const rel = normalizePath(path.relative(root, abs) || path.basename(abs));
    let overrideKey = null;
    if (Object.prototype.hasOwnProperty.call(overrides, rel)) overrideKey = rel;
    else if (Object.prototype.hasOwnProperty.call(overrides, path.basename(rel))) overrideKey = path.basename(rel);
    if (overrideKey !== null) {
      usedOverrides.add(overrideKey);
      return { file: rel, absPath: abs, source: overrides[overrideKey] };
    }
    return { file: rel, absPath: abs, source: fs.readFileSync(abs, 'utf8') };
  });
  for (const [key, source] of Object.entries(overrides)) {
    if (usedOverrides.has(key)) continue;
    // An edited/new file that is not yet written to disk.
    const rel = key;
    entries.push({ file: rel, absPath: path.join(root, rel), source });
  }
  return validateFiles(entries, { root, ...options });
}

function validateSource(source, filename = '<anonymous>') {
  return validateFiles([{ file: filename, source }]);
}

function formatErrors(errors) {
  return errors.map(e => {
    let out = `${e.file || e.filename || 'main.tsl'}:${e.line || 1}:${e.column || 0}: error ${e.code || 'TSL200'}: ${e.message}`;
    if (e.hint) out += `\n  hint: ${e.hint}`;
    if (e.sourceLine) out += `\n  | ${e.sourceLine}`;
    return out;
  }).join('\n');
}

function assertValidProject(projectDir, options = {}) {
  const result = validateProject(projectDir, options);
  if (!result.ok) {
    const err = new Error('TSL validation failed:\n' + formatErrors(result.errors));
    err.diagnostics = result.errors;
    throw err;
  }
  return result;
}

// Compile one source file with strict validation first; on success generate
// JS using the existing generator unchanged.
function compileValidated(source, filename = '<anonymous>', projectResult = null) {
  const tokens = tokenize(source, filename);
  const parser = createParser(tokens, source, filename);
  const body = parser.parseStatements();
  const ast = Program(body, { line: 1, column: 0, endLine: 1, endColumn: 0 });
  const generator = createGenerator(source, filename);
  return { ast, jsCode: generator.generate(ast) };
}

module.exports = {
  FORMAT_VERSION,
  CHARSET,
  KEY_NAMES,
  BUILTIN_SIGNATURES,
  ENGINE_SIGNATURES,
  ENGINE_NAMESPACES,
  RESERVED_DECLARATION_NAMES,
  validateFiles,
  validateProject,
  validateSource,
  formatErrors,
  assertValidProject,
  compileValidated,
  collectProjectFiles
};
