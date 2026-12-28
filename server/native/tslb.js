// Owner: Time And Time Studio
// TSL bytecode compiler (TSLB format 1) shared with TMG native export.
'use strict';

const fs = require('fs');
const path = require('path');

const strict = require(path.join(__dirname, '..', '..', 'TSL', 'src', 'strict.js'));

const TSLB_FORMAT_VER = 1;
const TSLB_API_VER = 1;
const TSLB_MAGIC = 'TSLB';
const TSLB_HEADER_SIZE = 16;
const TSLB_SECTION_ENTRY_SIZE = 16;
const TSLB_FUNCTION_SIZE = 32;
const TSLB_ASSET_SIZE = 16;

const SECTION = {
  STRINGS: 1,
  CONSTANTS: 2,
  FUNCTIONS: 3,
  MODULES: 4,
  ASSET_REFS: 5,
  LINES: 6,
};

const FUNC_FLAG = {
  PUBLIC: 1,
  COROUTINE: 2,
  SCRIPT: 4,
  TASK: 8,
};

const OP = {
  NOP: 0,
  LOADK: 1,
  LOAD_NULL: 2,
  LOAD_TRUE: 3,
  LOAD_FALSE: 4,
  MOVE: 5,
  GET_ENV: 6,
  SET_ENV: 7,
  LOAD_PUBLIC: 8,
  CLOSURE: 9,
  JMP: 10,
  JMP_FALSE: 11,
  JMP_TRUE: 12,
  CALL: 13,
  RETURN: 14,
  RETURN_NULL: 15,
  BUILTIN: 16,
  ENGINE: 17,
  ENGINE_GET: 18,
  ENGINE_SET: 19,
  ADD: 20,
  SUB: 21,
  MUL: 22,
  DIV: 23,
  MOD: 24,
  EQ: 25,
  NEQ: 26,
  LT: 27,
  LE: 28,
  GT: 29,
  GE: 30,
  NOT: 31,
  GET_PROP: 32,
  SET_PROP: 33,
  NEW_ARRAY: 34,
  NEW_OBJECT: 35,
  MAKE_ITER: 36,
  ITER_NEXT: 37,
  WAIT: 38,
};

const BUILTIN = {
  PRINT: 0,
  APPEND: 1,
  CREATE_THREAD: 2,
  SEND: 3,
  LIST_THREADS: 4,
  STOP_THREAD: 5,
  ABS: 6,
  SQRT: 7,
  POW: 8,
  FLOOR: 9,
  CEIL: 10,
  ROUND: 11,
  MIN: 12,
  MAX: 13,
  SIN: 14,
  COS: 15,
  TAN: 16,
  LOG: 17,
  EXP: 18,
  RANDOM: 19,
};

const ENGINE = {
  RECT: 0,
  IMAGE: 1,
  GET_CANVAS_SIZE: 2,
  KEY: 3,
  TEXT: 4,
  TEXT_WIDTH: 5,
  SET_GAME: 6,
  FPS: 7,
  REQUEST_FULLSCREEN: 8,
  EXIT_FULLSCREEN: 9,
  SET_FULLSCREEN_CALLBACK: 10,
  HAS_TAB_SWITCHED: 11,
  PRELOAD: 12,
  CHECKPRELOAD: 13,
  PRELOADFAILED: 14,
  UNLOAD: 15,
  AUDIO_PLAY: 16,
  AUDIO_STOP: 17,
  AUDIO_PAUSE: 18,
  AUDIO_RESUME: 19,
  MOUSE_DOWN: 20,
  TOUCH_DOWN: 21,
  TOUCH_X: 22,
  TOUCH_Y: 23,
  HITBOX: 24,
  CHECKHIT: 25,
  SETUP_INFO: 26,
  SETUP_BROWSE_FOLDER: 27,
  SETUP_INSTALL_START: 28,
  SETUP_INSTALL_STEP: 29,
  SETUP_LAUNCH: 30,
  SETUP_OPEN_FOLDER: 31,
  SETUP_QUIT: 32,
  SETUP_WINDOW: 33,
  SETUP_TEXT_INPUT: 34,
  SETUP_UNINSTALL: 35,
};

const ENGINE_PROP = {
  AUDIO_VOLUME: 0,
  AUDIO_SFX_VOLUME: 1,
  AUDIO_BGM_VOLUME: 2,
  AUDIO_MUTED_SFX: 3,
  AUDIO_MUTED_BGM: 4,
  MOUSE_X: 5,
  MOUSE_Y: 6,
};

const QNAN = 0x7ffc000000000000n;
const TAG_NULL = QNAN | 1n;
const TAG_FALSE = QNAN | 2n;
const TAG_TRUE = QNAN | 3n;
const STR_REF_TAG = 0xfff1000000000000n;

const ASSET_TYPE = { PNG: 1, WAV: 2, FONT: 3 };

function instr(op, a = 0, b = 0, c = 0) {
  return ((op & 0xff) | ((a & 0xff) << 8) | ((b & 0xff) << 16) | ((c & 0xff) << 24)) >>> 0;
}
function instrBx(op, a = 0, bx = 0) {
  return ((op & 0xff) | ((a & 0xff) << 8) | ((bx & 0xffff) << 16)) >>> 0;
}

// ---------------------------------------------------------------------------
// Expression normalization for JS evaluation order
// The TSL parser groups some binary chains differently from JavaScript's
// precedence rules while the JS generator emits the raw infix string.  Flatten
// each binary expression back to infix tokens (preserving explicit parens from
// ParenthesizedExpression) and rebuild it with JavaScript precedence and
// left-associativity so the VM matches the generated JS exactly.
// ---------------------------------------------------------------------------
const JS_PRECEDENCE = {
  '||': 1, '&&': 2,
  '==': 3, '!=': 3,
  '<': 4, '<=': 4, '>': 4, '>=': 4,
  '+': 5, '-': 5,
  '*': 6, '/': 6, '%': 6,
};

function jsOp(op) {
  if (op === 'and') return '&&';
  if (op === 'or') return '||';
  return op;
}

function flattenExpr(node, out) {
  if (!node) return;
  switch (node.type) {
    case 'BinaryExpression':
      flattenExpr(node.left, out);
      out.push({ kind: 'op', op: jsOp(node.operator), node });
      flattenExpr(node.right, out);
      break;
    case 'UnaryExpression':
      if (node.operator === 'not') {
        out.push({ kind: 'not', node });
        flattenExpr(node.argument, out);
      } else {
        out.push({ kind: 'leaf', node });
      }
      break;
    case 'ParenthesizedExpression':
      out.push({ kind: 'lparen', node });
      flattenExpr(node.expression, out);
      out.push({ kind: 'rparen', node });
      break;
    default:
      out.push({ kind: 'leaf', node });
  }
}

function parseNormalizedTokens(tokens, state) {
  function parseBinary(minPrec) {
    let left = parseUnary();
    while (state.pos < tokens.length) {
      const t = tokens[state.pos];
      if (t.kind !== 'op') break;
      const prec = JS_PRECEDENCE[t.op];
      if (prec === undefined || prec < minPrec) break;
      state.pos++;
      const right = parseBinary(prec + 1);
      left = { type: 'BinaryExpression', operator: t.op, left, right, location: t.node.location, synthetic: true };
    }
    return left;
  }
  function parseUnary() {
    const t = tokens[state.pos];
    if (t && t.kind === 'not') {
      state.pos++;
      const arg = parseUnary();
      return { type: 'UnaryExpression', operator: 'not', argument: arg, location: t.node.location, synthetic: true };
    }
    if (t && t.kind === 'lparen') {
      state.pos++;
      const inner = parseBinary(0);
      const close = tokens[state.pos];
      if (close && close.kind === 'rparen') state.pos++;
      return inner;
    }
    state.pos++;
    return t ? t.node : { type: 'NullLiteral', value: null, location: { line: 1 } };
  }
  return parseBinary(0);
}

const normalizedCache = new WeakMap();
function normalizeExpr(node) {
  if (!node || typeof node !== 'object') return node;
  if (node.synthetic) return node;
  if (normalizedCache.has(node)) return normalizedCache.get(node);
  let result = node;
  if (node.type === 'BinaryExpression' || node.type === 'ParenthesizedExpression' ||
      (node.type === 'UnaryExpression' && node.operator === 'not')) {
    const tokens = [];
    flattenExpr(node, tokens);
    // If there are no parens/ops (e.g. parenthesized literal), just unwrap.
    if (tokens.length === 1 && tokens[0].kind === 'leaf') {
      result = tokens[0].node;
    } else {
      result = parseNormalizedTokens(tokens, { pos: 0 });
    }
  }
  normalizedCache.set(node, result);
  return result;
}

function astHasWait(node) {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(astHasWait);
  if (node.type === 'FunctionDeclaration') return false;
  if (node.type === 'CallExpression' && node.callee && node.callee.type === 'Identifier' && node.callee.name === 'wait') return true;
  for (const k of Object.keys(node)) {
    if (k === 'location') continue;
    if (astHasWait(node[k])) return true;
  }
  return false;
}

function constantBitsForNumber(num) {
  const buf = Buffer.alloc(8);
  buf.writeDoubleLE(num, 0);
  return buf.readBigUInt64LE(0);
}

class TslbCompiler {
  constructor(options = {}) {
    this.strings = [];
    this.stringMap = new Map();
    this.constants = []; // {kind, value, strIdx}
    this.constantMap = new Map();
    this.functions = [];
    this.modules = [];
    this.assetRefs = [];
    this.assetMap = new Map();
    this.publicFunctions = new Map(options.publicFunctions || []);
  }

  internString(str) {
    str = String(str);
    if (this.stringMap.has(str)) return this.stringMap.get(str);
    const idx = this.strings.length;
    this.strings.push(str);
    this.stringMap.set(str, idx);
    return idx;
  }

  addConstant(entry) {
    let key;
    if (entry.kind === 'number') key = 'n:' + String(entry.value) + ':' + (Object.is(entry.value, -0) ? '-0' : '0');
    else if (entry.kind === 'string') key = 's:' + entry.value;
    else if (entry.kind === 'bool') key = 'b:' + entry.value;
    else key = 'null';
    if (this.constantMap.has(key)) return this.constantMap.get(key);
    const idx = this.constants.length;
    const item = { ...entry };
    if (entry.kind === 'string') item.strIdx = this.internString(entry.value);
    this.constants.push(item);
    this.constantMap.set(key, idx);
    return idx;
  }

  constNumber(value) { return this.addConstant({ kind: 'number', value: Number(value) }); }
  constString(value) { return this.addConstant({ kind: 'string', value: String(value) }); }

  addAsset(pathValue, type) {
    const normalized = String(pathValue).replace(/\\/g, '/');
    const key = type + ':' + normalized;
    if (this.assetMap.has(key)) return this.assetMap.get(key);
    const idx = this.assetRefs.length;
    this.assetRefs.push({ path: normalized, type, flags: 1 });
    this.assetMap.set(key, idx);
    return idx;
  }

  createModule(file) {
    const idx = this.modules.length;
    const module = { name: file, initFunc: -1, publicFuncs: [] };
    this.modules.push(module);
    return { module, idx };
  }

  createFunction({ name, moduleIdx, flags = 0, arity = 0 }) {
    const idx = this.functions.length;
    const func = {
      index: idx,
      name,
      moduleIdx,
      flags,
      arity,
      code: [],
      lines: [],
      numSlots: 0,
    };
    this.functions.push(func);
    return func;
  }

  isPublicName(name) {
    return this.publicFunctions.has(name);
  }

  compile(modulesEntries) {
    for (const { file, ast } of modulesEntries) {
      const { module, idx: moduleIdx } = this.createModule(file);
      const initFunc = this.createFunction({
        name: file,
        moduleIdx,
        flags: FUNC_FLAG.SCRIPT | (astHasWait(ast.body) ? FUNC_FLAG.COROUTINE : 0),
      });
      module.initFunc = initFunc.index;
      const fc = new FunctionCompiler(this, initFunc, null, null, module, ast);
      fc.compileModuleBody(ast.body || []);
      initFunc.numSlots = Math.max(fc.nextLocalSlot, fc.maxSlots);
      if (initFunc.numSlots > 255) throw new Error(`Function '${file}' uses too many registers (${initFunc.numSlots}); split the file`);
    }
    return this;
  }
}

class FunctionCompiler {
  constructor(compiler, func, parentFC, capturedOuterScope, module, ast) {
    this.compiler = compiler;
    this.func = func;
    this.parentFC = parentFC;
    this.nextLocalSlot = 0;
    this.maxSlots = 0;
    this.tempTop = 0;
    this.loops = [];
    this.module = module;
    const scope = { parent: capturedOuterScope || null, symbols: new Map(), owner: this };
    this.scopes = [scope];
    this.ast = ast;
  }

  currentScope() { return this.scopes[this.scopes.length - 1]; }
  pushScope() {
    const scope = { parent: this.currentScope(), symbols: new Map(), owner: this };
    this.scopes.push(scope);
    return scope;
  }
  popScope() { this.scopes.pop(); }

  declareSymbol(name, scope = this.currentScope()) {
    const slot = this.nextLocalSlot++;
    if (this.nextLocalSlot > this.maxSlots) this.maxSlots = this.nextLocalSlot;
    scope.symbols.set(name, { slot, owner: this });
    return slot;
  }

  allocLocal() {
    const slot = this.nextLocalSlot++;
    if (this.nextLocalSlot > this.maxSlots) this.maxSlots = this.nextLocalSlot;
    if (this.nextLocalSlot > 255) throw new Error('Too many local variables in one function (limit 255)');
    return slot;
  }

  allocTemp() {
    const slot = Math.max(this.nextLocalSlot, this.tempTop);
    this.tempTop = slot + 1;
    if (this.tempTop > this.maxSlots) this.maxSlots = this.tempTop;
    if (this.tempTop > 255) throw new Error('Expression requires too many temporary registers');
    return slot;
  }

  allocTempRange(count) {
    const base = Math.max(this.nextLocalSlot, this.tempTop);
    this.tempTop = base + count;
    if (this.tempTop > this.maxSlots) this.maxSlots = this.tempTop;
    if (this.tempTop > 255) throw new Error('Expression requires too many temporary registers');
    return base;
  }

  tempMark() { return this.tempTop; }
  releaseTemp(mark) { this.tempTop = mark; }

  emit(op, a = 0, b = 0, c = 0, line = 1) {
    const idx = this.func.code.length;
    this.func.code.push(instr(op, a, b, c));
    this.func.lines.push(line || 1);
    return idx;
  }
  emitBx(op, a = 0, bx = 0, line = 1) {
    const idx = this.func.code.length;
    this.func.code.push(instrBx(op, a, bx));
    this.func.lines.push(line || 1);
    return idx;
  }
  patchJump(idx, target) {
    const op = this.func.code[idx] & 0xff;
    this.func.code[idx] = instrBx(op, 0, target);
  }
  patchJumpAB(idx, a, target) {
    const op = this.func.code[idx] & 0xff;
    this.func.code[idx] = instrBx(op, a, target);
  }
  here() { return this.func.code.length; }

  lineOf(node) { return (node && node.location && node.location.line) || 1; }

  resolveSymbol(name) {
    let scope = this.currentScope();
    while (scope) {
      if (scope.symbols.has(name)) {
        const sym = scope.symbols.get(name);
        let depth = 0;
        let owner = this;
        while (owner && owner !== sym.owner) { owner = owner.parentFC; depth++; }
        if (!owner) return null;
        return { slot: sym.slot, depth };
      }
      scope = scope.parent;
    }
    return null;
  }

  // Pre-scan direct function declarations: allocate a slot for the name, create
  // the function record, and emit its closure at block entry (hoisting).
  predeclareFunctions(stmts) {
    const pending = [];
    for (const stmt of stmts) {
      if (!stmt || stmt.type !== 'FunctionDeclaration') continue;
      const name = stmt.name.name;
      const slot = this.declareSymbol(name);
      const coroutine = !!stmt.isTask || astHasWait(stmt.body);
      const flags = (stmt.isPublic ? FUNC_FLAG.PUBLIC : 0) |
        (coroutine ? FUNC_FLAG.COROUTINE : 0) |
        (stmt.isTask ? FUNC_FLAG.TASK : 0);
      const fn = this.compiler.createFunction({
        name,
        moduleIdx: this.module ? this.compiler.modules.indexOf(this.module) : this.func.moduleIdx,
        flags,
        arity: (stmt.parameters || []).length,
      });
      if (stmt.isPublic) this.module.publicFuncs.push(fn.index);
      this.emitBx(OP.CLOSURE, slot, fn.index, this.lineOf(stmt));
      pending.push({ stmt, slot, fn });
    }
    return pending;
  }

  compileNestedFunction(pendingItem) {
    const { stmt, fn } = pendingItem;
    const child = new FunctionCompiler(
      this.compiler, fn, this, this.currentScope(),
      this.module, this.ast
    );
    for (const param of stmt.parameters || []) {
      child.declareSymbol(param.name);
    }
    child.compileBlockStatements(stmt.body || [], { newScope: false });
    child.emit(OP.RETURN_NULL, 0, 0, 0, child.lineOf(stmt));
    fn.numSlots = Math.max(child.nextLocalSlot, child.maxSlots);
    if (fn.numSlots > 255) throw new Error(`Function '${fn.name}' uses too many registers (${fn.numSlots})`);
  }

  compileModuleBody(stmts) {
    const pending = this.predeclareFunctions(stmts);
    const pendingMap = new Map(pending.map(p => [p.stmt, p]));
    for (const stmt of stmts) {
      if (stmt && stmt.type === 'FunctionDeclaration') {
        const item = pendingMap.get(stmt);
        if (item) this.compileNestedFunction(item);
        continue;
      }
      this.compileStatement(stmt);
    }
    this.emit(OP.RETURN_NULL, 0, 0, 0, 1);
  }

  compileBlockStatements(stmts, options = {}) {
    const newScope = options.newScope !== false;
    if (newScope) this.pushScope();
    const pending = this.predeclareFunctions(stmts);
    const pendingMap = new Map(pending.map(p => [p.stmt, p]));
    for (const stmt of stmts) {
      if (stmt && stmt.type === 'FunctionDeclaration') {
        const item = pendingMap.get(stmt);
        if (item) this.compileNestedFunction(item);
        continue;
      }
      this.compileStatement(stmt);
    }
    if (newScope) this.popScope();
  }

  compileStatement(stmt) {
    if (!stmt || !stmt.type) return;
    const mark = this.tempMark();
    try {
      switch (stmt.type) {
        case 'SetStatement': {
          const name = stmt.left.name;
          const slot = this.declareSymbol(name);
          const temp = this.allocTemp();
          this.compileExpr(stmt.right, temp);
          this.emit(OP.MOVE, slot, temp, 0, this.lineOf(stmt));
          break;
        }
        case 'Assignment':
          this.compileAssignment(stmt.left, stmt.right, stmt);
          break;
        case 'ExpressionStatement':
          this.compileExpressionStatement(stmt.expression, stmt);
          break;
        case 'IfStatement': {
          const cond = this.allocTemp();
          this.compileExpr(stmt.condition, cond);
          const jf = this.emitBx(OP.JMP_FALSE, cond, 0, this.lineOf(stmt));
          this.compileBlockStatements(stmt.consequent || [], { newScope: true });
          if (stmt.alternate) {
            const jend = this.emitBx(OP.JMP, 0, 0, this.lineOf(stmt));
            this.patchJumpAB(jf, cond, this.here());
            this.compileBlockStatements(stmt.alternate, { newScope: true });
            this.patchJump(jend, this.here());
          } else {
            this.patchJumpAB(jf, cond, this.here());
          }
          break;
        }
        case 'WhileStatement': {
          const start = this.here();
          const cond = this.allocTemp();
          this.compileExpr(stmt.condition, cond);
          const jf = this.emitBx(OP.JMP_FALSE, cond, 0, this.lineOf(stmt));
          const loop = { breaks: [], continues: [], continueTarget: start };
          this.loops.push(loop);
          this.compileBlockStatements(stmt.body || [], { newScope: true });
          this.loops.pop();
          const contTarget = loop.continueTarget;
          for (const j of loop.continues) this.patchJump(j, contTarget);
          this.emitBx(OP.JMP, 0, start, this.lineOf(stmt));
          for (const j of loop.breaks) this.patchJump(j, this.here());
          this.patchJumpAB(jf, cond, this.here());
          break;
        }
        case 'ForStatement':
          this.compileForStatement(stmt);
          break;
        case 'ReturnStatement': {
          if (stmt.argument) {
            const t = this.allocTemp();
            this.compileExpr(stmt.argument, t);
            this.emit(OP.RETURN, t, 0, 0, this.lineOf(stmt));
          } else {
            this.emit(OP.RETURN_NULL, 0, 0, 0, this.lineOf(stmt));
          }
          break;
        }
        case 'BreakStatement': {
          const loop = this.loops[this.loops.length - 1];
          if (loop) loop.breaks.push(this.emitBx(OP.JMP, 0, 0, this.lineOf(stmt)));
          break;
        }
        case 'ContinueStatement': {
          const loop = this.loops[this.loops.length - 1];
          if (loop) loop.continues.push(this.emitBx(OP.JMP, 0, 0, this.lineOf(stmt)));
          break;
        }
        case 'Pass':
          break;
        default:
          break;
      }
    } finally {
      this.releaseTemp(mark);
    }
  }

  emitStoreSymbol(sym, valueReg, line) {
    if (sym.depth === 0) {
      if (sym.slot !== valueReg) this.emit(OP.MOVE, sym.slot, valueReg, 0, line);
    } else {
      this.emit(OP.SET_ENV, valueReg, sym.depth, sym.slot, line);
    }
  }

  compileAssignment(left, right, node) {
    const line = this.lineOf(node);
    if (left.type === 'Identifier') {
      const sym = this.resolveSymbol(left.name);
      if (!sym) throw new Error(`Internal compiler error: unresolved variable '${left.name}' at line ${line}`);
      const val = this.allocTemp();
      this.compileExpr(right, val);
      this.emitStoreSymbol(sym, val, line);
      return;
    }
    if (left.type === 'MemberExpression') {
      const engineProp = enginePropertyOf(left);
      if (engineProp !== null) {
        const val = this.allocTemp();
        this.compileExpr(right, val);
        this.emit(OP.ENGINE_SET, engineProp, val, 0, line);
        return;
      }
      const obj = this.allocTemp();
      this.compileExpr(left.object, obj);
      const key = this.allocTemp();
      this.emitBx(OP.LOADK, key, this.compiler.constString(left.property.name), line);
      const val = this.allocTemp();
      this.compileExpr(right, val);
      this.emit(OP.SET_PROP, obj, key, val, line);
      return;
    }
    if (left.type === 'ArrayAccess') {
      const obj = this.allocTemp();
      this.compileExpr(left.object, obj);
      const key = this.allocTemp();
      this.compileExpr(left.index, key);
      const val = this.allocTemp();
      this.compileExpr(right, val);
      this.emit(OP.SET_PROP, obj, key, val, line);
      return;
    }
    throw new Error(`Internal compiler error: invalid assignment target at line ${line}`);
  }

  compileForStatement(stmt) {
    const line = this.lineOf(stmt);
    if (stmt.variable && stmt.iterable) {
      this.pushScope();
      try {
        const loopName = stmt.variable.name;
        const loopVarSlot = this.declareSymbol(loopName);
        const iterSlot = this.allocLocal();
        const flagSlot = this.allocLocal();
        const iterableTemp = this.allocTemp();
        this.compileExpr(stmt.iterable, iterableTemp);
        this.emit(OP.MOVE, iterSlot, iterableTemp, 0, line);
        this.emit(OP.MAKE_ITER, iterSlot, 0, 0, line);
        const start = this.here();
        this.emit(OP.ITER_NEXT, loopVarSlot, iterSlot, flagSlot, line);
        const jf = this.emitBx(OP.JMP_FALSE, flagSlot, 0, line);
        const loop = { breaks: [], continues: [], continueTarget: start };
        this.loops.push(loop);
        this.compileBlockStatements(stmt.body || [], { newScope: true });
        this.loops.pop();
        for (const j of loop.continues) this.patchJump(j, loop.continueTarget);
        this.emitBx(OP.JMP, 0, start, line);
        for (const j of loop.breaks) this.patchJump(j, this.here());
        this.patchJumpAB(jf, flagSlot, this.here());
      } finally {
        this.popScope();
      }
      return;
    }
    // C-style / range loop: init, condition, update
    this.pushScope();
    try {
      let loopVarSymbol = null;
      if (stmt.init && stmt.init.type === 'Assignment' && stmt.init.left.type === 'Identifier') {
        const slot = this.declareSymbol(stmt.init.left.name);
        loopVarSymbol = { slot, depth: 0 };
        const temp = this.allocTemp();
        this.compileExpr(stmt.init.right, temp);
        this.emitStoreSymbol(loopVarSymbol, temp, line);
      }
      const start = this.here();
      const cond = this.allocTemp();
      this.compileExpr(stmt.condition, cond);
      const jf = this.emitBx(OP.JMP_FALSE, cond, 0, line);
      const loop = { breaks: [], continues: [], continueTarget: null };
      this.loops.push(loop);
      this.compileBlockStatements(stmt.body || [], { newScope: true });
      this.loops.pop();
      loop.continueTarget = this.here();
      for (const j of loop.continues) this.patchJump(j, loop.continueTarget);
      if (stmt.update) {
        if (stmt.update.type === 'Assignment') this.compileAssignment(stmt.update.left, stmt.update.right, stmt.update);
        else {
          const t = this.allocTemp();
          this.compileExpr(stmt.update, t);
        }
      }
      this.emitBx(OP.JMP, 0, start, line);
      for (const j of loop.breaks) this.patchJump(j, this.here());
      this.patchJumpAB(jf, cond, this.here());
    } finally {
      this.popScope();
    }
  }

  compileExpressionStatement(expr, stmt) {
    if (!expr) return;
    const mark = this.tempMark();
    const dest = this.allocTemp();
    this.compileExpr(expr, dest);
    this.releaseTemp(mark);
  }

  // ---------------- expression compiler ----------------
  compileExpr(node, dest) {
    node = normalizeExpr(node);
    const line = this.lineOf(node);
    if (!node) {
      this.emit(OP.LOAD_NULL, dest, 0, 0, line);
      return;
    }
    switch (node.type) {
      case 'NumberLiteral': {
        const k = this.compiler.constNumber(node.value);
        this.emitBx(OP.LOADK, dest, k, line);
        return;
      }
      case 'StringLiteral': {
        const k = this.compiler.constString(node.value);
        this.emitBx(OP.LOADK, dest, k, line);
        return;
      }
      case 'BooleanLiteral':
        if (node.value) this.emit(OP.LOAD_TRUE, dest, 0, 0, line);
        else this.emit(OP.LOAD_FALSE, dest, 0, 0, line);
        return;
      case 'NullLiteral':
        this.emit(OP.LOAD_NULL, dest, 0, 0, line);
        return;
      case 'Identifier': {
        const name = node.name;
        if (name === 'daw') { this.emit(OP.LOAD_NULL, dest, 0, 0, line); return; }
        if (ENGINE_IDENTIFIERS.has(name) || BUILTIN_IDENTIFIERS.has(name)) {
          // Bare engine/builtin references (rare); not callable as values here.
          this.emit(OP.LOAD_NULL, dest, 0, 0, line);
          return;
        }
        const sym = this.resolveSymbol(name);
        if (sym) {
          if (sym.depth === 0) {
            if (dest !== sym.slot) this.emit(OP.MOVE, dest, sym.slot, 0, line);
          } else {
            this.emit(OP.GET_ENV, dest, sym.depth, sym.slot, line);
          }
          return;
        }
        if (this.compiler.isPublicName(name)) {
          this.emitBx(OP.LOAD_PUBLIC, dest, this.compiler.constString(name), line);
          return;
        }
        this.emit(OP.LOAD_NULL, dest, 0, 0, line);
        return;
      }
      case 'UnaryExpression': {
        if (node.operator === 'not') {
          this.compileExpr(node.argument, dest);
          this.emit(OP.NOT, dest, dest, 0, line);
          return;
        }
        this.compileExpr(node.argument, dest);
        return;
      }
      case 'BinaryExpression':
        this.compileBinary(node, dest);
        return;
      case 'ParenthesizedExpression':
        this.compileExpr(node.expression, dest);
        return;
      case 'CallExpression':
        this.compileCall(node, dest);
        return;
      case 'MemberExpression': {
        const engineProp = enginePropertyOf(node);
        if (engineProp !== null) {
          this.emitBx(OP.ENGINE_GET, dest, engineProp, line);
          return;
        }
        const mark = this.tempMark();
        const obj = this.allocTemp();
        this.compileExpr(node.object, obj);
        const key = this.allocTemp();
        this.emitBx(OP.LOADK, key, this.compiler.constString(node.property.name), line);
        this.emit(OP.GET_PROP, dest, obj, key, line);
        this.releaseTemp(mark);
        return;
      }
      case 'ArrayAccess': {
        const mark = this.tempMark();
        const obj = this.allocTemp();
        this.compileExpr(node.object, obj);
        const key = this.allocTemp();
        this.compileExpr(node.index, key);
        this.emit(OP.GET_PROP, dest, obj, key, line);
        this.releaseTemp(mark);
        return;
      }
      case 'ArrayExpression': {
        const elements = node.elements || [];
        if (elements.length === 0) {
          this.emit(OP.NEW_ARRAY, dest, 0, 0, line);
          return;
        }
        if (elements.length > 255) throw new Error(`Array literal at line ${line} has too many elements (limit 255)`);
        const mark = this.tempMark();
        const base = this.allocTempRange(elements.length);
        for (let i = 0; i < elements.length; i++) this.compileExpr(elements[i], base + i);
        this.emit(OP.NEW_ARRAY, dest, base, elements.length, line);
        this.releaseTemp(mark);
        return;
      }
      case 'ObjectExpression': {
        this.emit(OP.NEW_OBJECT, dest, 0, 0, line);
        for (const prop of node.properties || []) {
          const mark = this.tempMark();
          const key = this.allocTemp();
          this.emitBx(OP.LOADK, key, this.compiler.constString(prop.key.name), this.lineOf(prop));
          const val = this.allocTemp();
          this.compileExpr(prop.value, val);
          this.emit(OP.SET_PROP, dest, key, val, this.lineOf(prop));
          this.releaseTemp(mark);
        }
        return;
      }
      default:
        this.emit(OP.LOAD_NULL, dest, 0, 0, line);
        return;
    }
  }

  compileBinary(node, dest) {
    const line = this.lineOf(node);
    const op = jsOp(node.operator);
    if (op === '&&' || op === '||') {
      this.compileExpr(node.left, dest);
      const jump = op === '&&'
        ? this.emitBx(OP.JMP_FALSE, dest, 0, line)
        : this.emitBx(OP.JMP_TRUE, dest, 0, line);
      this.compileExpr(node.right, dest);
      this.patchJumpAB(jump, dest, this.here());
      return;
    }
    const opcode = {
      '+': OP.ADD, '-': OP.SUB, '*': OP.MUL, '/': OP.DIV, '%': OP.MOD,
      '==': OP.EQ, '!=': OP.NEQ, '<': OP.LT, '<=': OP.LE, '>': OP.GT, '>=': OP.GE,
    }[op];
    if (opcode === undefined) throw new Error(`Internal compiler error: unsupported operator ${op}`);
    const mark = this.tempMark();
    const l = this.allocTemp();
    const r = this.allocTemp();
    this.compileExpr(node.left, l);
    this.compileExpr(node.right, r);
    this.emit(opcode, dest, l, r, line);
    this.releaseTemp(mark);
  }

  compileCall(node, dest) {
    const line = this.lineOf(node);
    const callee = normalizeExpr(node.callee);
    const args = node.arguments || [];
    const mark = this.tempMark();

    // wait(ms?) -> OP_WAIT
    if (callee && callee.type === 'Identifier' && callee.name === 'wait') {
      const ms = this.allocTemp();
      if (args.length > 0) this.compileExpr(args[0], ms);
      else this.emitBx(OP.LOADK, ms, this.compiler.constNumber(0), line);
      this.emit(OP.WAIT, ms, 0, 0, line);
      this.emit(OP.LOAD_NULL, dest, 0, 0, line);
      this.releaseTemp(mark);
      return;
    }

    // .append(item)
    if (callee && callee.type === 'MemberExpression' && callee.property && callee.property.name === 'append' &&
        !isEngineNamespaceName(callee.object && callee.object.name)) {
      const base = this.allocTempRange(Math.max(1, args.length + 1));
      this.compileExpr(callee.object, base);
      for (let i = 0; i < args.length && i < 1; i++) {
        this.compileExpr(args[i], base + 1 + i);
      }
      this.emit(OP.BUILTIN, base, BUILTIN.APPEND, args.length + 1, line);
      if (dest !== base) this.emit(OP.MOVE, dest, base, 0, line);
      this.releaseTemp(mark);
      return;
    }

    // Builtin functions
    if (callee && callee.type === 'Identifier' && BUILTIN_CALLS[callee.name] !== undefined) {
      const id = BUILTIN_CALLS[callee.name];
      // validate constant asset paths for preload-like builtins not needed
      const count = args.length;
      const base = this.allocTempRange(Math.max(1, count));
      for (let i = 0; i < count; i++) this.compileExpr(args[i], base + i);
      this.emit(OP.BUILTIN, base, id, count, line);
      if (dest !== base) this.emit(OP.MOVE, dest, base, 0, line);
      this.releaseTemp(mark);
      return;
    }

    // Engine functions
    if (callee && callee.type === 'Identifier' && ENGINE_CALLS[callee.name] !== undefined) {
      const id = ENGINE_CALLS[callee.name];
      this.recordAssetCall(callee.name, args);
      const count = args.length;
      const base = this.allocTempRange(Math.max(1, count));
      for (let i = 0; i < count; i++) this.compileExpr(args[i], base + i);
      this.emit(OP.ENGINE, base, id, count, line);
      if (dest !== base) this.emit(OP.MOVE, dest, base, 0, line);
      this.releaseTemp(mark);
      return;
    }
    if (callee && callee.type === 'MemberExpression' && callee.object && callee.object.type === 'Identifier' &&
        ENGINE_METHOD_CALLS[callee.object.name] && ENGINE_METHOD_CALLS[callee.object.name][callee.property.name] !== undefined) {
      const id = ENGINE_METHOD_CALLS[callee.object.name][callee.property.name];
      const fullName = `${callee.object.name}.${callee.property.name}`;
      if (fullName === 'audio.play') this.recordAssetCall('audio.play', args);
      if (fullName === 'audio.stop') this.recordAssetCall('audio.stop', args);
      const count = args.length;
      const base = this.allocTempRange(Math.max(1, count));
      for (let i = 0; i < count; i++) this.compileExpr(args[i], base + i);
      this.emit(OP.ENGINE, base, id, count, line);
      if (dest !== base) this.emit(OP.MOVE, dest, base, 0, line);
      this.releaseTemp(mark);
      return;
    }

    // Generic callable value (user function, callback parameter, public function, property function)
    const total = 1 + args.length;
    const base = this.allocTempRange(total);
    this.compileExpr(callee, base);
    for (let i = 0; i < args.length; i++) this.compileExpr(args[i], base + 1 + i);
    this.emit(OP.CALL, base, base, args.length, line);
    if (dest !== base) this.emit(OP.MOVE, dest, base, 0, line);
    this.releaseTemp(mark);
  }

  recordAssetCall(name, args) {
    if (!args || args.length === 0) return;
    const literal = (arg) => {
      if (!arg) return null;
      let n = arg;
      while (n && n.type === 'ParenthesizedExpression') n = n.expression;
      return n && n.type === 'StringLiteral' ? n.value : null;
    };
    if (name === 'image') {
      const p = literal(args[0]);
      if (p !== null) this.compiler.addAsset(p, ASSET_TYPE.PNG);
    } else if (name === 'audio.play' || name === 'audio.stop' || name === 'unload') {
      const p = literal(args[0]);
      if (p !== null) {
        const lower = p.toLowerCase();
        if (lower.endsWith('.wav')) this.compiler.addAsset(p, ASSET_TYPE.WAV);
        else if (lower.endsWith('.png')) this.compiler.addAsset(p, ASSET_TYPE.PNG);
      }
    } else if (name === 'preload') {
      const scan = (arg, kind) => {
        if (!arg) return;
        let n = arg;
        while (n && n.type === 'ParenthesizedExpression') n = n.expression;
        if (n.type === 'StringLiteral') {
          const lower = n.value.toLowerCase();
          if (lower.endsWith('.wav')) this.compiler.addAsset(n.value, ASSET_TYPE.WAV);
          else if (lower.endsWith('.png')) this.compiler.addAsset(n.value, ASSET_TYPE.PNG);
        } else if (n.type === 'ArrayExpression') {
          for (const el of n.elements || []) scan(el, kind);
        } else if (n.type === 'ObjectExpression') {
          for (const prop of n.properties || []) {
            const k = prop.key && prop.key.name;
            if (k === 'images') scan(prop.value, 'png');
            else if (k === 'audio') scan(prop.value, 'wav');
          }
        }
      };
      for (const arg of args) scan(arg, null);
    }
  }
}

function enginePropertyOf(node) {
  if (!node || node.type !== 'MemberExpression') return null;
  const obj = node.object;
  if (!obj || obj.type !== 'Identifier') return null;
  const prop = node.property && node.property.name;
  if (obj.name === 'audio') {
    if (prop === 'volume') return ENGINE_PROP.AUDIO_VOLUME;
    if (prop === 'sfxVolume') return ENGINE_PROP.AUDIO_SFX_VOLUME;
    if (prop === 'bgmVolume') return ENGINE_PROP.AUDIO_BGM_VOLUME;
    if (prop === 'mutedSfx') return ENGINE_PROP.AUDIO_MUTED_SFX;
    if (prop === 'mutedBgm') return ENGINE_PROP.AUDIO_MUTED_BGM;
  } else if (obj.name === 'mouse') {
    if (prop === 'x') return ENGINE_PROP.MOUSE_X;
    if (prop === 'y') return ENGINE_PROP.MOUSE_Y;
  }
  return null;
}

function isEngineNamespaceName(name) {
  return name === 'audio' || name === 'mouse' || name === 'touch' || name === 'setup';
}

const ENGINE_IDENTIFIERS = new Set([
  'rect', 'image', 'getCanvasSize', 'key', 'text', 'textWidth', 'setGame', 'fps',
  'requestFullscreen', 'exitFullscreen', 'setFullscreenCallback', 'hasTabSwitched',
  'preload', 'checkpreload', 'preloadfailed', 'unload', 'hitbox', 'checkhit', 'audio', 'mouse', 'touch', 'setup',
]);
const BUILTIN_IDENTIFIERS = new Set(['print', 'wait', 'createThread', 'send', 'listThreads', 'stopThread', 'daw']);

const BUILTIN_CALLS = {
  print: BUILTIN.PRINT,
  createThread: BUILTIN.CREATE_THREAD,
  send: BUILTIN.SEND,
  listThreads: BUILTIN.LIST_THREADS,
  stopThread: BUILTIN.STOP_THREAD,
  abs: BUILTIN.ABS,
  sqrt: BUILTIN.SQRT,
  pow: BUILTIN.POW,
  floor: BUILTIN.FLOOR,
  ceil: BUILTIN.CEIL,
  round: BUILTIN.ROUND,
  min: BUILTIN.MIN,
  max: BUILTIN.MAX,
  sin: BUILTIN.SIN,
  cos: BUILTIN.COS,
  tan: BUILTIN.TAN,
  log: BUILTIN.LOG,
  exp: BUILTIN.EXP,
  random: BUILTIN.RANDOM,
};

const ENGINE_CALLS = {
  rect: ENGINE.RECT,
  image: ENGINE.IMAGE,
  getCanvasSize: ENGINE.GET_CANVAS_SIZE,
  key: ENGINE.KEY,
  text: ENGINE.TEXT,
  textWidth: ENGINE.TEXT_WIDTH,
  setGame: ENGINE.SET_GAME,
  fps: ENGINE.FPS,
  requestFullscreen: ENGINE.REQUEST_FULLSCREEN,
  exitFullscreen: ENGINE.EXIT_FULLSCREEN,
  setFullscreenCallback: ENGINE.SET_FULLSCREEN_CALLBACK,
  hasTabSwitched: ENGINE.HAS_TAB_SWITCHED,
  preload: ENGINE.PRELOAD,
  checkpreload: ENGINE.CHECKPRELOAD,
  preloadfailed: ENGINE.PRELOADFAILED,
  unload: ENGINE.UNLOAD,
  hitbox: ENGINE.HITBOX,
  checkhit: ENGINE.CHECKHIT,
};

const ENGINE_METHOD_CALLS = {
  setup: {
    info: ENGINE.SETUP_INFO,
    browseFolder: ENGINE.SETUP_BROWSE_FOLDER,
    installStart: ENGINE.SETUP_INSTALL_START,
    installStep: ENGINE.SETUP_INSTALL_STEP,
    launch: ENGINE.SETUP_LAUNCH,
    openFolder: ENGINE.SETUP_OPEN_FOLDER,
    quit: ENGINE.SETUP_QUIT,
    window: ENGINE.SETUP_WINDOW,
    textInput: ENGINE.SETUP_TEXT_INPUT,
    uninstall: ENGINE.SETUP_UNINSTALL,
  },
  audio: {
    play: ENGINE.AUDIO_PLAY,
    stop: ENGINE.AUDIO_STOP,
    pause: ENGINE.AUDIO_PAUSE,
    resume: ENGINE.AUDIO_RESUME,
  },
  mouse: { down: ENGINE.MOUSE_DOWN },
  touch: { exists: ENGINE.TOUCH_DOWN, down: ENGINE.TOUCH_DOWN, x: ENGINE.TOUCH_X, y: ENGINE.TOUCH_Y },
};

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------
function u32le(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0, 0); return b; }
function u16le(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v & 0xffff, 0); return b; }
function align8(n) { return (n + 7) & ~7; }

function encodeConstant(compiler, entry) {
  const buf = Buffer.alloc(8);
  if (entry.kind === 'number') {
    buf.writeDoubleLE(entry.value, 0);
  } else if (entry.kind === 'string') {
    buf.writeBigUInt64LE(STR_REF_TAG | BigInt(entry.strIdx), 0);
  } else if (entry.kind === 'bool') {
    buf.writeBigUInt64LE(entry.value ? TAG_TRUE : TAG_FALSE, 0);
  } else {
    buf.writeBigUInt64LE(TAG_NULL, 0);
  }
  return buf;
}

function serialize(compiler) {
  // STRINGS section
  const stringParts = [];
  for (const s of compiler.strings) {
    const bytes = Buffer.from(s, 'utf8');
    stringParts.push(u32le(bytes.length), bytes);
  }
  const stringsData = Buffer.concat(stringParts);

  // CONSTANTS section
  const constantsData = Buffer.concat(compiler.constants.map(e => encodeConstant(compiler, e)));

  // Lay out functions: table then code
  const funcCount = compiler.functions.length;
  let codeOffset = funcCount * TSLB_FUNCTION_SIZE;
  const funcCodeParts = [];
  const lineParts = [];
  let lineStart = 0;
  const funcRecords = compiler.functions.map(fn => {
    const codeBytes = Buffer.alloc(fn.code.length * 4);
    for (let i = 0; i < fn.code.length; i++) codeBytes.writeUInt32LE(fn.code[i] >>> 0, i * 4);
    const linesBytes = Buffer.alloc(fn.lines.length * 4);
    for (let i = 0; i < fn.lines.length; i++) linesBytes.writeUInt32LE(fn.lines[i] >>> 0, i * 4);
    const record = {
      fn,
      codeOffset,
      codeCount: fn.code.length,
      lineStart,
      codeBytes,
      linesBytes,
    };
    codeOffset += align8(codeBytes.length);
    lineStart += fn.lines.length;
    funcCodeParts.push(codeBytes, Buffer.alloc(align8(codeBytes.length) - codeBytes.length));
    lineParts.push(linesBytes);
    return record;
  });
  const funcTable = Buffer.concat(funcRecords.map(rec => {
    const fn = rec.fn;
    return Buffer.concat([
      u32le(compiler.internString(fn.name)),
      u32le(fn.moduleIdx),
      u32le(fn.flags),
      u32le(fn.arity),
      u32le(fn.numSlots),
      u32le(rec.codeOffset),
      u32le(rec.codeCount),
      u32le(rec.lineStart),
    ]);
  }));
  const functionsData = Buffer.concat([funcTable, ...funcCodeParts]);
  const linesData = Buffer.concat(lineParts);

  // MODULES section: 16-byte entries then public function index array
  const publicList = [];
  let publicBase = compiler.modules.length * 16;
  const moduleEntries = compiler.modules.map((mod, i) => {
    const entry = Buffer.concat([
      u32le(compiler.internString(mod.name)),
      u32le(mod.initFunc < 0 ? 0xffffffff : mod.initFunc),
      u32le(publicBase + publicList.length * 4),
      u32le(mod.publicFuncs.length),
    ]);
    for (const fi of mod.publicFuncs) publicList.push(u32le(fi));
    return entry;
  });
  const modulesData = Buffer.concat([...moduleEntries, ...publicList]);

  // ASSET_REFS section
  const assetEntries = compiler.assetRefs.map(ref => Buffer.concat([
    u32le(compiler.internString(ref.path)),
    u32le(ref.type),
    u32le(ref.flags),
    u32le(0),
  ]));
  const assetsData = Buffer.concat(assetEntries);

  // Strings indices used in records must be interned before serializing
  // module/function names; re-encode module/function tables if internString
  // added entries during table construction.
  // (internString calls above may append new strings, so rebuild everything
  // after finalizing the string table.)
  const stringsParts2 = [];
  for (const s of compiler.strings) {
    const bytes = Buffer.from(s, 'utf8');
    stringsParts2.push(u32le(bytes.length), bytes);
  }
  const finalStringsData = Buffer.concat(stringsParts2);
  const finalFuncTable = Buffer.concat(funcRecords.map(rec => {
    const fn = rec.fn;
    return Buffer.concat([
      u32le(compiler.internString(fn.name)),
      u32le(fn.moduleIdx),
      u32le(fn.flags),
      u32le(fn.arity),
      u32le(fn.numSlots),
      u32le(rec.codeOffset),
      u32le(rec.codeCount),
      u32le(rec.lineStart),
    ]);
  }));
  const finalFunctionsData = Buffer.concat([finalFuncTable, ...funcCodeParts]);
  const finalModuleEntries = compiler.modules.map(mod => Buffer.concat([
    u32le(compiler.internString(mod.name)),
    u32le(mod.initFunc < 0 ? 0xffffffff : mod.initFunc),
    u32le(0),
    u32le(mod.publicFuncs.length),
  ]));
  // public list offsets recomputed
  const finalPublicList = [];
  let pubIdx = 0;
  const finalModules = compiler.modules.map(mod => {
    const start = compiler.modules.length * 16 + pubIdx * 4;
    for (const fi of mod.publicFuncs) { finalPublicList.push(u32le(fi)); pubIdx++; }
    return Buffer.concat([
      u32le(compiler.internString(mod.name)),
      u32le(mod.initFunc < 0 ? 0xffffffff : mod.initFunc),
      u32le(start),
      u32le(mod.publicFuncs.length),
    ]);
  });
  const finalAssets = compiler.assetRefs.map(ref => Buffer.concat([
    u32le(compiler.internString(ref.path)),
    u32le(ref.type),
    u32le(ref.flags),
    u32le(0),
  ]));
  const finalStrings = (() => {
    const parts = [];
    for (const s of compiler.strings) {
      const bytes = Buffer.from(s, 'utf8');
      parts.push(u32le(bytes.length), bytes);
    }
    return Buffer.concat(parts);
  })();

  void stringsData; void stringsParts2; void finalStringsData;
  void moduleEntries; void modulesData; void publicBase; void publicList;
  void assetEntries; void assetsData;
  void funcTable; void functionsData; void finalModuleEntries;

  const sections = [
    { id: SECTION.STRINGS, count: compiler.strings.length, data: finalStrings },
    { id: SECTION.CONSTANTS, count: compiler.constants.length, data: constantsData },
    { id: SECTION.FUNCTIONS, count: funcCount, data: finalFunctionsData },
    { id: SECTION.MODULES, count: compiler.modules.length, data: Buffer.concat([...finalModules, ...finalPublicList]) },
    { id: SECTION.ASSET_REFS, count: compiler.assetRefs.length, data: Buffer.concat(finalAssets) },
    { id: SECTION.LINES, count: lineStart, data: linesData },
  ];

  let offset = align8(TSLB_HEADER_SIZE + sections.length * TSLB_SECTION_ENTRY_SIZE);
  const sectionTableParts = [];
  const dataParts = [];
  let cursor = offset;
  for (const sec of sections) {
    const start = cursor;
    const padded = align8(sec.data.length);
    sectionTableParts.push(Buffer.concat([
      u32le(sec.id), u32le(start), u32le(sec.data.length), u32le(sec.count),
    ]));
    const pad = Buffer.alloc(padded - sec.data.length);
    dataParts.push(sec.data, pad);
    cursor = start + padded;
  }
  const fileSize = cursor;
  const header = Buffer.concat([
    Buffer.from(TSLB_MAGIC, 'ascii'),
    u16le(TSLB_FORMAT_VER),
    u16le(TSLB_API_VER),
    u32le(sections.length),
    u32le(fileSize),
  ]);
  const preamble = Buffer.alloc(offset);
  header.copy(preamble, 0);
  Buffer.concat(sectionTableParts).copy(preamble, TSLB_HEADER_SIZE);
  return Buffer.concat([preamble, ...dataParts], fileSize);
}

// Parse helper for tests and packers.
function parseTslb(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  if (buffer.length < TSLB_HEADER_SIZE) throw new Error('TSLB file is too small');
  const magic = buffer.toString('ascii', 0, 4);
  if (magic !== TSLB_MAGIC) throw new Error(`Invalid TSLB magic: ${magic}`);
  const formatVer = buffer.readUInt16LE(4);
  const apiVer = buffer.readUInt16LE(6);
  const sectionCount = buffer.readUInt32LE(8);
  const fileSize = buffer.readUInt32LE(12);
  if (formatVer !== TSLB_FORMAT_VER) throw new Error(`Unsupported TSLB format version ${formatVer}`);
  if (fileSize !== buffer.length) throw new Error(`TSLB file_size mismatch (${fileSize} != ${buffer.length})`);
  const sections = [];
  for (let i = 0; i < sectionCount; i++) {
    const off = TSLB_HEADER_SIZE + i * TSLB_SECTION_ENTRY_SIZE;
    sections.push({
      id: buffer.readUInt32LE(off),
      offset: buffer.readUInt32LE(off + 4),
      size: buffer.readUInt32LE(off + 8),
      count: buffer.readUInt32LE(off + 12),
    });
  }
  function section(id) { return sections.find(s => s.id === id); }
  const strSec = section(SECTION.STRINGS);
  const strings = [];
  {
    let p = strSec ? strSec.offset : 0;
    const end = strSec ? strSec.offset + strSec.size : 0;
    while (p < end) {
      const len = buffer.readUInt32LE(p); p += 4;
      strings.push(buffer.toString('utf8', p, p + len)); p += len;
    }
  }
  const constSec = section(SECTION.CONSTANTS);
  const constants = [];
  if (constSec) {
    for (let i = 0; i < constSec.count; i++) {
      const off = constSec.offset + i * 8;
      const raw = buffer.readBigUInt64LE(off);
      if ((raw & 0xffff000000000000n) === STR_REF_TAG) {
        constants.push({ kind: 'string', strIdx: Number(raw & 0xffffffffn), value: strings[Number(raw & 0xffffffffn)] });
      } else if (raw === TAG_NULL) constants.push({ kind: 'null', value: null });
      else if (raw === TAG_TRUE) constants.push({ kind: 'bool', value: true });
      else if (raw === TAG_FALSE) constants.push({ kind: 'bool', value: false });
      else constants.push({ kind: 'number', value: buffer.readDoubleLE(off) });
    }
  }
  const fnSec = section(SECTION.FUNCTIONS);
  const functions = [];
  if (fnSec) {
    for (let i = 0; i < fnSec.count; i++) {
      const off = fnSec.offset + i * TSLB_FUNCTION_SIZE;
      const nameStr = buffer.readUInt32LE(off);
      const moduleIdx = buffer.readUInt32LE(off + 4);
      const flags = buffer.readUInt32LE(off + 8);
      const arity = buffer.readUInt32LE(off + 12);
      const numSlots = buffer.readUInt32LE(off + 16);
      const codeOffset = buffer.readUInt32LE(off + 20);
      const codeCount = buffer.readUInt32LE(off + 24);
      const lineStart = buffer.readUInt32LE(off + 28);
      const code = [];
      for (let j = 0; j < codeCount; j++) code.push(buffer.readUInt32LE(fnSec.offset + codeOffset + j * 4));
      functions.push({ index: i, name: strings[nameStr], moduleIdx, flags, arity, numSlots, codeOffset, codeCount, lineStart, code });
    }
  }
  const modSec = section(SECTION.MODULES);
  const modules = [];
  if (modSec) {
    for (let i = 0; i < modSec.count; i++) {
      const off = modSec.offset + i * 16;
      const nameStr = buffer.readUInt32LE(off);
      const initFunc = buffer.readUInt32LE(off + 4);
      const publicStart = buffer.readUInt32LE(off + 8);
      const publicCount = buffer.readUInt32LE(off + 12);
      const publicFuncs = [];
      for (let j = 0; j < publicCount; j++) publicFuncs.push(buffer.readUInt32LE(modSec.offset + publicStart + j * 4));
      modules.push({ name: strings[nameStr], initFunc, publicFuncs });
    }
  }
  const assetSec = section(SECTION.ASSET_REFS);
  const assetRefs = [];
  if (assetSec) {
    for (let i = 0; i < assetSec.count; i++) {
      const off = assetSec.offset + i * TSLB_ASSET_SIZE;
      const pathStr = buffer.readUInt32LE(off);
      assetRefs.push({ path: strings[pathStr], type: buffer.readUInt32LE(off + 4), flags: buffer.readUInt32LE(off + 8) });
    }
  }
  const lineSec = section(SECTION.LINES);
  const lines = [];
  if (lineSec) {
    for (let i = 0; i < lineSec.count; i++) lines.push(buffer.readUInt32LE(lineSec.offset + i * 4));
  }
  return { formatVer, apiVer, sectionCount, fileSize, sections, strings, constants, functions, modules, assetRefs, lines };
}

function compileEntries(entries, options = {}) {
  const validation = strict.validateFiles(entries, options);
  if (!validation.ok) {
    const err = new Error('TSL validation failed:\n' + strict.formatErrors(validation.errors));
    err.diagnostics = validation.errors;
    throw err;
  }
  const modulesEntries = [];
  for (const file of validation.files) {
    const res = validation.results.get(file);
    if (!res || !res.ast) throw new Error(`Missing AST for ${file}`);
    modulesEntries.push({ file, ast: res.ast });
  }
  const publicFunctions = [];
  for (const [name, entry] of validation.publicFunctions) {
    publicFunctions.push([name, entry]);
  }
  const compiler = new TslbCompiler({ publicFunctions });
  compiler.compile(modulesEntries);
  const buffer = serialize(compiler);
  return {
    buffer,
    compiler,
    validation,
    functions: compiler.functions,
    modules: compiler.modules,
    constants: compiler.constants,
    strings: compiler.strings,
    assetRefs: compiler.assetRefs,
  };
}

function compileProject(projectDir, options = {}) {
  const root = path.resolve(projectDir);
  const files = strict.collectProjectFiles(root, options);
  if (files.length === 0) throw new Error('No .tsl files found in project.');
  const entries = files.map(f => ({
    file: path.relative(root, f).split(path.sep).join('/'),
    absPath: f,
    source: fs.readFileSync(f, 'utf8'),
  }));
  const result = compileEntries(entries, { root, ...options });
  result.projectDir = root;
  return result;
}

function compileSources(sources, options = {}) {
  let entries;
  if (Array.isArray(sources)) {
    entries = sources.map((s, i) => typeof s === 'string'
      ? { file: `file${i}.tsl`, source: s }
      : { file: s.file || s.filename || `file${i}.tsl`, source: s.source });
  } else {
    entries = Object.entries(sources).map(([file, source]) => ({ file, source }));
  }
  return compileEntries(entries, options);
}

module.exports = {
  TSLB_FORMAT_VER,
  TSLB_API_VER,
  TSLB_MAGIC,
  SECTION,
  FUNC_FLAG,
  OP,
  BUILTIN,
  ENGINE,
  ENGINE_PROP,
  ASSET_TYPE,
  compileEntries,
  compileProject,
  compileSources,
  parseTslb,
};
