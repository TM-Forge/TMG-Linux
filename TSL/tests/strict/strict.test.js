'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const strict = require('../../src/strict');
const { tokenize } = require('../../src/lexer');
const { createParser } = require('../../src/parser');
const { createValidator } = require('../../src/validator');
const { createGenerator } = require('../../src/generator');
const { Program } = require('../../src/ast');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS:', name); }
  catch (err) { console.error('FAIL:', name); console.error(err.stack || err); process.exit(1); }
}

function oldCompile(source, filename = 'test.tsl') {
  const tokens = tokenize(source, filename);
  const parser = createParser(tokens, source, filename);
  const body = parser.parseStatements();
  const ast = Program(body, { line: 1, column: 0, endLine: 1, endColumn: 0 });
  createValidator(source, filename).validate(ast);
  return { ast, jsCode: createGenerator(source, filename).generate(ast) };
}

function expectError(name, source, pattern, filename = 'test.tsl') {
  test(name, () => {
    const result = strict.validateSource(source, filename);
    assert.equal(result.ok, false, `Expected error for:\n${source}`);
    assert.ok(result.errors.length > 0);
    const all = result.errors.map(e => e.message + ' ' + (e.hint || '')).join('\n');
    if (pattern) assert.match(all, pattern, `Error text did not match ${pattern}:\n${all}`);
    for (const e of result.errors) {
      assert.ok(e.file, 'diagnostic must include file');
      assert.ok(e.line >= 1, 'diagnostic must include line');
      assert.ok(typeof e.column === 'number', 'diagnostic must include column');
      assert.ok(e.hint, 'diagnostic must include a hint');
    }
  });
}

function expectValid(name, source, filename = 'game.tsl') {
  test(name, () => {
    const result = strict.validateSource(source, filename);
    assert.equal(result.ok, true, `Expected valid:\n${source}\nErrors: ${strict.formatErrors(result.errors)}`);
  });
}

// ---------------- valid programs and byte-identical generated JS ----------------
const VALID_PROGRAMS = [
  `print("Hello, World!")\n`,
  `set x = 10\nset y = "hello"\nset z = true\nprint(x)\nprint(y)\nprint(z)\n`,
  `set a = 10\nset b = 3\nprint(a + b)\nprint(a * b)\nprint(a % b)\n`,
  `set x = 15\nif x > 10:\n    print("big")\nelse:\n    print("small")\n`,
  `for i in range(3):\n    print(i)\n`,
  `function add(a, b):\n    return a + b\n\nset result = add(5, 10)\nprint(result)\n`,
  `set items = [1, 2, 3]\nprint(items[0])\nitems.append(4)\n`,
  `set obj = { x: 10, y: 20 }\nprint(obj.x)\n`,
  `function update(dt):\n  pass\n\nfunction draw():\n  pass\n\nfps(60)\nsetGame({update: update, draw: draw})\n`,
  `set x = 1\nif x > 0:\n  x = x + 1\nelse:\n  x = 0\nwhile x > 0:\n  x = x - 1\n`,
  `set a = true and false\nset b = true or false\nset c = not true\nprint(a, b, c)\n`,
  `set s = "a\\nb\\t\\"c\\"\\\\"\nprint(s.length)\n`,
  `function a(x):\n  return x\nfunction b():\n  return a(1)\nset r = b()\n`,
  `set obj = {}\nfunction helper(v):\n  return v\nobj.f = helper\nprint(obj.f(2))\n`,
  `function worker(data, reply):\n  set local = data + 1\n  reply(local)\ncreateThread(1, worker)\nprint(daw)\n`.replace('print(daw)\n', ''),
  `function worker(data, reply):\n  reply(data)\nset h = worker\ncreateThread(2, h)\nlistThreads()\nstopThread(2)\n`,
  `set x = 0 - 5\nset y = abs(x)\nset z = min(x, y)\nprint(pow(2, 3), floor(1.5), ceil(1.2), round(1.4), sqrt(4), sin(0), cos(0), tan(0), log(1), exp(0))\n`,
  `set flag = true\nset v = flag == true\nset w = 1 != 2\nset q = "a" == "b"\nprint(v, w, q)\n`,
  `preload(["img/bg.png", "music/bgm.wav"])\npreload({ images: ["img/a.png"], audio: ["sfx/a.wav"] })\nwhile not checkpreload():\n  pass\nif preloadfailed():\n  print("failed")\n`,
  `set w = textWidth("Hello เก้าอี้", 32)\ntext("Hello เก้าอี้\\nบรรทัด 2", 10, 10, w, "#ffffff")\n`,
  `set canvas = getCanvasSize()\nrect(0, 0, canvas.width, canvas.height, "#000000")\nimage("img/player.png", 10, 20, 0, 1, 1, 0, 0, 32, 32)\n`,
  `audio.volume = 0.8\nset v = audio.volume\naudio.play("sfx/jump.wav", "sfx")\naudio.play("music/a.wav", "bgm", true)\naudio.stop("sfx/jump.wav")\naudio.pause()\naudio.resume()\naudio.stop()\n`,
  `if key("ArrowLeft") and key("a") and key(" ") and key("F11") and key("Numpad0"):\n  print(mouse.x, mouse.y)\nif mouse.down(0):\n  print(touch.down(0), touch.x(1), touch.y(3))\n`,
  `set d = { name: "x" }\nfor k in d:\n  print(k)\nfor v in [1, 2]:\n  print(v)\n`,
  `public function shared(a):\n  return a + 1\nset x = shared(1)\n`,
  `public function test(): return true\nif test():\n  print("yes")\nelse:\n  print("no")\n`,
  `public function test(): return\nif test():\n  print("yes")\nelse:\n  print("no")\n`,
  `set x = 1\nif x: print("one")\nelse: print("no")\n`,
  `set x = 10 # comment\n`,
];

for (let i = 0; i < VALID_PROGRAMS.length; i++) {
  const source = VALID_PROGRAMS[i];
  test(`valid program #${i + 1} compiles to identical JS`, () => {
    const checked = strict.validateSource(source, `valid${i}.tsl`);
    assert.equal(checked.ok, true, strict.formatErrors(checked.errors));
    const before = oldCompile(source, `valid${i}.tsl`).jsCode;
    const after = strict.compileValidated(source, `valid${i}.tsl`).jsCode;
    assert.equal(after, before, 'strict path changed generated JavaScript');
  });
}

// ---------------- operators ----------------
expectError('rejects +=', 'set x = 1\nx += 5\n', /Operator '\+=' is not supported/);
expectError('rejects -=', 'set x = 1\nx -= 5\n', /Operator '-=' is not supported/);
expectError('rejects *=', 'set x = 1\nx *= 5\n', /Operator '\*=' is not supported/);
expectError('rejects /=', 'set x = 1\nx /= 5\n', /Operator '\/=' is not supported/);
expectError('rejects unary minus', 'set x = -5\n', /Unary minus/);
expectError('rejects in outside for', 'set x = 1\nif x in [1, 2]:\n  pass\n', /Expected ':'|in/);

// ---------------- syntax ----------------
expectError('rejects extra text at end of line', 'set a = 1 2\n', /Unexpected text after/);
expectError('rejects semicolon', 'set x = 1;\n', /Semicolons are not supported/);
expectError('rejects unknown string escape', 'set s = "a\\q"\n', /Unknown escape sequence/);
expectError('rejects leading zero number', 'set n = 007\n', /starting with 0/);
expectError('rejects string object key', 'set p = {"a": 1}\n', /Expected IDENTIFIER|String keys/);

// ---------------- names ----------------
expectError('rejects undeclared variable', 'print(zzz + 1)\n', /Undefined variable 'zzz'/);
expectError('rejects use before set', 'print(x)\nset x = 1\n', /used before it is declared/);
expectError('rejects duplicate set in same scope', 'set x = 1\nset x = 2\n', /already declared/);
expectError('rejects duplicate set in nested block', 'if true:\n  set x = 1\n  set x = 2\n', /already declared/);
expectError('rejects duplicate parameter', 'function f(a, a):\n  return a\n', /Duplicate parameter/);
expectError('rejects duplicate object key', 'set p = { a: 1, a: 2 }\n', /Duplicate object key/);
expectError('rejects JS reserved word', 'set class = 1\n', /reserved/);
expectError('rejects JS reserved word function', 'function new():\n  pass\n', /reserved/);
expectError('rejects builtin name min', 'function min(a, b):\n  return a\n', /min.*conflicts|reserved/);
expectError('rejects builtin name print', 'set print = 1\n', /reserved|conflicts/);
expectError('rejects engine API name text', 'function text(a):\n  return a\n', /reserved|conflicts/);
expectError('rejects engine API name textWidth', 'set textWidth = 1\n', /reserved|conflicts/);
expectError('rejects engine API name audio', 'set audio = 1\n', /reserved|conflicts/);
expectError('rejects engine API name key param', 'function f(key):\n  return key\n', /reserved|conflicts/);
expectError('rejects document global', 'set x = document.title\n', /JavaScript global 'document'/);

// ---------------- set ----------------
expectError('rejects set p.x', 'set p.x = 1\n', /set can only declare a variable name/);
expectError('rejects set a[0]', 'set a[0] = 2\n', /set can only declare a variable name/);

// ---------------- calls ----------------
expectError('rejects nonexistent function', 'foo()\n', /Undefined function 'foo'/);
expectError('rejects builtin arg count', 'set x = abs(1, 2)\n', /abs\(\) expects 1 argument/);
expectError('rejects engine arg count', 'rect(1, 2, 3, 4)\n', /rect\(\) expects 5 to 8 arguments/);
expectError('rejects user arg count', 'function f(a):\n  return a\nf(1, 2)\n', /f\(\) expects 1 argument/);
expectError('rejects uppercase Keys call', 'set p = {a: 1}\nfoo()\n', /Undefined function/);
expectError('rejects append wrong arg count', 'set a = []\na.append()\n', /append\(\) expects exactly 1/);

// ---------------- methods ----------------
expectError('rejects p.keys()', 'set p = {a: 1}\nset k = p.keys()\n', /Method call '\.keys\(\)' is not supported/);
expectError('rejects p.values()', 'set p = {a: 1}\nset v = p.values()\n', /Method call '\.values\(\)' is not supported/);
expectError('rejects unknown method', 'set p = {a: 1}\np.foo()\n', /Method call '\.foo\(\)' is not supported/);
expectError('rejects unknown audio method', 'audio.record()\n', /Unknown engine method 'audio\.record'/);
expectValid('allows project function property', 'function helper(x):\n  return x\nset obj = { f: helper }\nset v = obj.f(1)\n');
expectValid('allows append method', 'set a = [1]\na.append(2)\nprint(a.length)\n');

// ---------------- input ----------------
expectError('rejects unknown key name', 'if key("NotAKey"):\n  pass\n', /Unknown key name 'NotAKey'/);
expectValid('accepts all Key Map forms', 'if key("SPACE") and key(" ") and key("ENTER") and key("Enter") and key("ESC") and key("Escape") and key("CTRL") and key("Control") and key("SHIFT") and key("ALT") and key("META") and key("CAPSLOCK") and key("TAB") and key("UP") and key("ArrowUp") and key("PAGEDOWN") and key("NUMPADADD") and key("NumpadAdd") and key("NUMPADPARENRIGHT") and key("F12") and key("x") and key("1"):\n  print("ok")\n');
expectError('rejects mouse.down out of range', 'if mouse.down(3):\n  pass\n', /mouse\.down\(\) button must be/);
expectError('rejects mouse.down negative constant', 'if mouse.down(-1):\n  pass\n', /Unary minus|mouse\.down/);
expectValid('accepts mouse.down 0-2', 'mouse.down(0)\nmouse.down(1)\nmouse.down(2)\n');
expectError('rejects touch id out of range', 'touch.down(4)\n', /touch finger id must be between 0 and 3/);
expectError('rejects touch.x out of range', 'touch.x(5)\n', /touch finger id must be between 0 and 3/);
expectValid('accepts touch ids 0-3', 'touch.down(0)\ntouch.x(1)\ntouch.y(2)\ntouch.down(3)\ntouch.exists(0)\n');
expectValid('accepts hitbox and checkhit with numbers', 'if hitbox(mouse.x, mouse.y, 10, 20, 100, 50):\n  print("hit")\nif checkhit(0, 0, 10, 10, 9, 9, 10, 10):\n  print("collide")\n');
expectError('rejects hitbox wrong arg count', 'hitbox(1, 2, 3, 4, 5)\n', /hitbox\(\) expects 6 arguments/);
expectError('rejects checkhit wrong arg count', 'checkhit(1, 2, 3, 4, 5, 6, 7)\n', /checkhit\(\) expects 8 arguments/);
expectError('rejects hitbox string coordinate', 'hitbox("x", 2, 3, 4, 5, 6)\n', /hitbox\(\) argument 1 must be a number, got string/);
expectError('rejects hitbox boolean size', 'hitbox(1, 2, 3, 4, true, 6)\n', /hitbox\(\) argument 5 must be a number, got boolean/);
expectError('rejects checkhit array box', 'checkhit(1, 2, [], 4, 5, 6, 7, 8)\n', /checkhit\(\) argument 3 must be a number, got array/);
expectError('rejects hitbox zero width', 'hitbox(1, 2, 3, 4, 0, 6)\n', /box width\/height at argument 5 must be greater than 0/);
expectError('rejects checkhit zero height', 'checkhit(1, 2, 3, 0, 5, 6, 7, 8)\n', /box width\/height at argument 4 must be greater than 0/);
expectError('typo in hitbox function is caught', 'hitTset(1, 2, 3, 4, 5, 6)\n', /Undefined function 'hitTset'/);
expectValid('accepts hitbox inside draw with variables', 'function draw():\n  if hitbox(mouse.x, mouse.y, 0, 0, 100, 100):\n    print("ok")\n');

// ---------------- unavailable / structure ----------------
expectError('rejects PI', 'set x = PI\n', /'PI' is not available/);
expectError('rejects free keys()', 'keys()\n', /'keys' is not available|Undefined function/);
expectError('rejects values() call', 'set p = {a: 1}\nvalues(p)\n', /'values' is not available|Undefined function/);
expectError('rejects range outside range-for', 'set x = range(5)\n', /range\(\) is only supported in the form/);
expectError('rejects range two arguments in for', 'for i in range(1, 5):\n  print(i)\n', /range\(\) is only supported in the form/);
expectError('rejects public nested in block', 'if true:\n  public function f():\n    pass\n', /public functions can only be declared at the top level/);
expectError('rejects public nested in function', 'function outer():\n  public function inner():\n    pass\n', /public functions can only be declared at the top level/);
expectError('rejects wait as value', 'set x = wait(5)\n', /wait\(\) cannot be used as a value/);
expectError('rejects wait in function arg', 'function f(x):\n  return x\nf(wait(5))\n', /wait\(\) cannot be used as a value/);
expectError('rejects wait in return', 'function f():\n  return wait(5)\n', /wait\(\) cannot be used as a value/);
expectValid('allows wait as statement', 'function f():\n  wait(10)\n  return 1\nset x = f()\n');
expectError('rejects handler outer variable', 'set outer = 1\nfunction worker(data, reply):\n  reply(outer)\ncreateThread(1, worker)\n', /handler cannot access outer variable 'outer'/);
expectError('rejects handler outer function', 'function helper():\n  return 1\nfunction worker(data, reply):\n  reply(helper())\ncreateThread(1, worker)\n', /handler cannot access outer variable or function 'helper'/);
expectError('rejects handler engine API', 'function worker(data, reply):\n  rect(0, 0, 1, 1, "#fff")\n  reply()\ncreateThread(1, worker)\n', /not available inside a createThread handler/);
expectValid('allows self-contained handler', 'function worker(data, reply):\n  set total = data + 1\n  function inner(v):\n    return v * 2\n  reply(inner(total))\ncreateThread(1, worker)\n');
test('generated thread runtime releases workers and blob URLs', () => {
  const source = 'function worker(data, reply):\n  reply(data)\ncreateThread(1, worker)\nstopThread(1)\n';
  const result = strict.compileValidated(source, 'threads.tsl');
  assert.match(result.jsCode, /__tmgReleaseThreads/);
  assert.match(result.jsCode, /entry\.worker\.onmessage = null/);
  assert.match(result.jsCode, /entry\.pending\.clear\(\)/);
  assert.match(result.jsCode, /URL\.revokeObjectURL\(entry\.url\)/);
  assert.match(result.jsCode, /pagehide/);
});
expectError('rejects handler not a function', 'createThread(1, 5)\n', /handler must be the name of a function/);
expectError('rejects break inside function inside loop', 'for i in range(3):\n  function f():\n    break\n', /break outside loop/);
expectError('rejects return outside function', 'return 1\n', /return outside function/);

// ---------------- equality known types ----------------
expectError('rejects 1 == "1"', 'set x = 1 == "1"\n', /types differ/);
expectError('rejects true == 1', 'set x = true == 1\n', /types differ/);
expectError('rejects null != false', 'set x = null != false\n', /types differ/);
expectValid('allows unknown type ==', 'function f(x):\n  return x == 1\nset b = f(1)\n');

// ---------------- assets / text ----------------
expectError('rejects image jpg', 'image("photo.jpg", 0, 0)\n', /image\(\) only supports \.png/);
expectError('rejects image no extension', 'image("photo", 0, 0)\n', /image\(\) only supports \.png/);
expectError('rejects audio mp3', 'audio.play("song.mp3", "sfx")\n', /audio\.play\(\) only supports \.wav/);
expectError('rejects audio bad type', 'audio.play("song.wav", "music")\n', /type must be "sfx" or "bgm"/);
expectError('rejects preload unsupported extension', 'preload(["a.png", "b.mp3"])\n', /preload only supports/);
expectError('rejects preload wrong group', 'preload({ images: ["a.wav"] })\n', /preload images only supports \.png/);
expectError('rejects unload unsupported extension', 'unload("a.mp3")\n', /unload\(\) only supports/);
expectError('rejects text unsupported character', 'text("漢字", 0, 0, 20)\n', /outside the baked Kanit font charset/);
expectError('rejects textWidth emoji', 'set w = textWidth("😀", 20)\n', /outside the baked Kanit font charset/);
expectValid('accepts asset and text APIs with valid constants', 'image("img/a.png", 0, 0)\naudio.play("sfx/a.wav", "bgm", true)\npreload(["a.png", "b.wav"])\nunload("a.wav")\ntext("สวัสดี Hello ๑๒๓", 0, 0, 24)\nset w = textWidth("สวัสดี", 24)\n');

// ---------------- cross-file public functions ----------------
test('project validation resolves public functions across files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tsl-strict-'));
  try {
    fs.writeFileSync(path.join(root, '.tmeconfig'), '{"exclude":[]}');
    fs.writeFileSync(path.join(root, 'game.tsl'), 'set x = util(2)\nprint(x)\n');
    fs.writeFileSync(path.join(root, 'util.tsl'), 'public function util(a):\n  return a * 2\n');
    const ok = strict.validateProject(root);
    assert.equal(ok.ok, true, strict.formatErrors(ok.errors));
    assert.ok(ok.publicFunctions.has('util'));

    fs.writeFileSync(path.join(root, 'game.tsl'), 'print(privateFn())\n');
    fs.writeFileSync(path.join(root, 'util.tsl'), 'function privateFn():\n  return 1\n');
    const bad = strict.validateProject(root);
    assert.equal(bad.ok, false);
    assert.match(bad.errors.map(e => e.message).join('\n'), /Undefined function 'privateFn'/);

    fs.writeFileSync(path.join(root, 'game.tsl'), 'print(util(1))\n');
    fs.writeFileSync(path.join(root, 'util.tsl'), 'public function util(a):\n  return a\n');
    fs.writeFileSync(path.join(root, 'other.tsl'), 'public function util(b):\n  return b\n');
    const dup = strict.validateProject(root);
    assert.equal(dup.ok, false);
    assert.match(dup.errors.map(e => e.message).join('\n'), /already defined/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('CLI check and build reject strict errors and keep valid output identical', () => {
  const cli = path.join(__dirname, '..', '..', 'src', 'cli.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsl-cli-strict-'));
  try {
    const badFile = path.join(tmpDir, 'bad.tsl');
    fs.writeFileSync(badFile, 'set x = -5\n');
    let failed = false;
    try { execFileSync(process.execPath, [cli, 'check', badFile], { encoding: 'utf8', stdio: 'pipe' }); }
    catch (err) { failed = true; assert.match(err.stderr, /Unary minus/); }
    assert.equal(failed, true);

    const goodSource = 'set x = 10\nfunction add(a):\n  return a + x\nprint(add(2))\n';
    const goodFile = path.join(tmpDir, 'good.tsl');
    const outFile = path.join(tmpDir, 'good.js');
    fs.writeFileSync(goodFile, goodSource);
    execFileSync(process.execPath, [cli, 'build', goodFile, '-o', outFile], { encoding: 'utf8' });
    assert.equal(fs.readFileSync(outFile, 'utf8'), oldCompile(goodSource, 'good.tsl').jsCode);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------- server diagnostics integration ----------------
test('TMG diagnostics use strict validator', () => {
  const { getDiagnostics } = require('../../../server/tsl-compiler');
  const diags = getDiagnostics('/nonexistent', 'set x = 1\nx += 2\n', 'game.tsl');
  assert.ok(diags.length > 0);
  assert.match(diags[0].message, /not supported/);
  assert.equal(getDiagnostics('/nonexistent', 'set x = 1\nprint(x)\n', 'game.tsl').length, 0);
});

console.log(`\nAll ${passed} strict tests passed`);

test('bare return does not consume the next line expression', () => {
  const source = 'public function test():\n  return\n  print("never")\nif test():\n  print("yes")\nelse:\n  print("no")\n';
  const checked = strict.validateSource(source, 'bare.tsl');
  assert.equal(checked.ok, true, strict.formatErrors(checked.errors));
  const { jsCode } = oldCompile(source, 'bare.tsl');
  assert.match(jsCode, /function test\(\) \{\n  return ;\n  console\.log\("never"\);\n\}/);
});

test('single-line public function and if suites generate normal JS', () => {
  const source = 'public function test(): return true\nif test(): print("yes")\nelse: print("no")\n';
  const checked = strict.validateSource(source, 'inline.tsl');
  assert.equal(checked.ok, true, strict.formatErrors(checked.errors));
  const { jsCode } = oldCompile(source, 'inline.tsl');
  assert.match(jsCode, /function test\(\) \{\n  return true;\n\}/);
  assert.match(jsCode, /if \(test\(\)\) \{\n  console\.log\("yes"\);\n\} else \{\n  console\.log\("no"\);\n\}/);
});
