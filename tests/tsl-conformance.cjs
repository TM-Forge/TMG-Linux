// Owner: Time And Time Studio
// TSL conformance: the JavaScript generator (Node) and the native C VM must
// produce identical output for the same .tsl sources.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { compileSources, parseTslb } = require('../server/native/tslb');
const { tokenize } = require('../TSL/src/lexer');
const { createParser } = require('../TSL/src/parser');
const { createGenerator } = require('../TSL/src/generator');
const { Program } = require('../TSL/src/ast');

const VM_BIN = process.env.TMR_VM_BIN || '';
if (!VM_BIN || !fs.existsSync(VM_BIN)) {
  console.log('SKIP: set TMR_VM_BIN to the built tmr-vm executable to run VM conformance');
  process.exit(0);
}

function generateJs(source, filename = 'game.tsl') {
  const tokens = tokenize(source, filename);
  const parser = createParser(tokens, source, filename);
  const body = parser.parseStatements();
  const ast = Program(body, { line: 1, column: 0, endLine: 1, endColumn: 0 });
  return createGenerator(source, filename).generate(ast);
}

function runNode(source) {
  const js = generateJs(source);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tsl-conf-node-'));
  try {
    const file = path.join(tmp, 'game.js');
    const body = js.replace(/^'use strict';\n/, '');
    const hasAwait = /\bawait\b/.test(body);
    const wrapped = 'globalThis.window = globalThis;\n' + (hasAwait ? `(async () => {\n${body}\n})();` : body);
    fs.writeFileSync(file, wrapped);
    return execFileSync(process.execPath, [file], { encoding: 'utf8', timeout: 15000 });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function runVm(sources) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tsl-conf-vm-'));
  try {
    const compiled = compileSources(sources);
    const parsed = parseTslb(compiled.buffer);
    assert.equal(parsed.formatVer, 1);
    assert.equal(parsed.apiVer, 1);
    const file = path.join(tmp, 'game.tslb');
    fs.writeFileSync(file, compiled.buffer);
    let stdout;
    try {
      stdout = execFileSync(VM_BIN, [file], { encoding: 'utf8', timeout: 15000 });
    } catch (err) {
      throw new Error(`VM failed: ${err.stderr || err.message}`);
    }
    return stdout;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS:', name); }
  catch (err) {
    console.error('FAIL:', name);
    console.error(err.stack || err);
    process.exit(1);
  }
}

function compare(name, source, entries = null) {
  test(name, () => {
    if (entries) {
      const nodeOut = (() => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tsl-conf-multi-'));
        try {
          for (const [file, src] of Object.entries(entries)) {
            if (file === 'game.tsl') {
              const js = generateJs(src);
              const body = js.replace(/^'use strict';\n/, '');
              // Load other public modules before running game.tsl.
              const imports = Object.keys(entries).filter(f => f !== 'game.tsl')
                .map(f => `await import('./${f.replace(/\.tsl$/, '.js')}');`).join('\n');
              const wrapped = `globalThis.window = globalThis;\n(async () => {\n${imports}\n${body}\n})();`;
              fs.writeFileSync(path.join(tmp, 'game.js'), wrapped);
            } else {
              const js = generateJs(src, file);
              fs.writeFileSync(path.join(tmp, file.replace(/\.tsl$/, '.js')), js.replace(/^'use strict';\n/, ''));
            }
          }
          return execFileSync(process.execPath, [path.join(tmp, 'game.js')], { encoding: 'utf8', timeout: 15000 });
        } finally {
          fs.rmSync(tmp, { recursive: true, force: true });
        }
      })();
      const vmOut = runVm(entries);
      assert.equal(vmOut, nodeOut, 'VM output differs from Node for multi-file project');
      return;
    }
    const nodeOut = runNode(source);
    const vmOut = runVm({ 'game.tsl': source });
    assert.equal(vmOut, nodeOut, 'VM output differs from Node');
  });
}

const PROGRAMS = {
  arithmetic: `set a = 10\nset b = 3\nprint(a + b)\nprint(a - b)\nprint(a * b)\nprint(a / b)\nprint(a % b)\nprint(a > b, a == 10, a != b, not false)\n`,
  numberFormatting: `print(0.1 + 0.2, 1 / 3, 1.0, 1000000, 0 - 0, 1 / (0 - 0), (0 - 0) / (0 - 0))\nprint(12345678901234567890, 0.000001, 0.0000001, 1.2345678901234567, 100000000000000000000)\n`,
  strings: `set s = "Hello"\nprint(s + " " + "world")\nprint(s.length)\nprint(s[1])\nprint("emoji 👋🎉".length)\nset t = "ไทย"\nprint(t + " " + s)\nprint(t.length)\nprint(t[0], s[4])\nprint(t < s, s == "Hello")\n`,
  booleans: `print(true and 5, false or 0, null or 3, not 0, not "", not [])\n`,
  comparison: `function same(a, b):\n  return a == b\nprint("10" < "9", "10" < 9, 10 < "9", null < 1, same([1], 1), [1,2] + "")\n`,
  controlFlow: `set total = 0\nfor i in range(10):\n  if i == 5:\n    continue\n  if i == 8:\n    break\n  total = total + i\nprint(total)\nset k = 0\nwhile k < 3:\n  print(k)\n  k = k + 1\n`,
  nestedLoops: `set out = 0\nfor i in range(5):\n  for j in range(5):\n    if j == 1:\n      continue\n    if j == 3:\n      break\n    out = out + 1\nprint(out)\n`,
  functions: `function fib(n):\n  if n < 2:\n    return n\n  return fib(n - 1) + fib(n - 2)\nprint(fib(10))\nfunction make():\n  set x = 5\n  function inner(v):\n    x = x + v\n    return x\n  return inner\nset f = make()\nprint(f(2))\nprint(f(3))\n`,
  closures: `function makeAdder(n):\n  function add(x):\n    return x + n\n  return add\nset add5 = makeAdder(5)\nset add9 = makeAdder(9)\nprint(add5(1), add9(1))\n`,
  arguments: `function inner(a, b):\n  return a * 10 + b\nfunction outer(x):\n  return inner(x, x + 1)\nprint(outer(4))\n`,
  arrays: `set a = [1, 2, 3]\na.append(4)\nprint(a)\nprint(a.length)\nprint(a[2])\na[1] = 20\nprint(a)\nfor v in a:\n  print(v)\nset m = [[1, 2], [3, 4]]\nprint(m[1][0])\nm[0][1] = 9\nprint(m)\n`,
  stringsIteration: `for ch in "abc":\n  print(ch)\n`,
  objects: `set p = { name: "Bob", age: 25 }\nprint(p.name)\nprint(p["age"])\np.age = 30\np.x = 1\nprint(p.age, p.x)\nprint(p)\nfunction helper(v):\n  return v * 2\nset o = { f: helper }\nprint(o.f(7))\n`,
  nestedObjects: `set o = { a: [1, { b: "x" }], f: { g: 2 } }\nprint(o.a[1].b, o.f.g)\nset it = o.a[1]\nit.b = "y"\nprint(o.a[1].b)\n`,
  math: `print(abs(0 - 5), sqrt(16), pow(2, 10), floor(1.9), ceil(1.1), round(1.5))\nprint(min(3, 7), max(3, 7), sin(0), cos(0), tan(0), log(1), exp(0))\n`,
  publicSameFile: `public function twice(x):\n  return x * 2\nprint(twice(21))\n`,
  publicInlineReturnIf: `public function test(): return true\nif test(): print("INLINE_YES")\nelse: print("INLINE_NO")\nprint("AFTER", test())\n`,
  bareReturnBoundary: `public function test():\n  return\n  print("never")\nif test():\n  print("YES")\nelse:\n  print("NO")\npublic function test2(): return false\nif test2(): print("BAD")\nelse: print("OK2")\n`,
  coroutineWait: `function runTask():\n  print("task start")\n  wait(20)\n  print("task end")\nfunction main():\n  print("before")\n  runTask()\n  print("after")\nmain()\n`,
  waitOrdering: `function a():\n  print("a1")\n  wait(30)\n  print("a2")\nfunction b():\n  print("b1")\n  wait(10)\n  print("b2")\n  wait(40)\n  print("b3")\na()\nb()\nprint("main")\n`,
  taskDeclaration: `task greet():\n  print("hello")\n  wait(5)\n  print("bye")\ngreet()\nprint("sync")\n`,
  gcStress: `set last = ""\nfor i in range(20000):\n  set s = "item-" + i\n  last = s\n  set a = [i, s]\nprint(last)\n`,
  explicitParensAndNot: `print(not (3 - 1) or not (2 != 0))\nprint(not ((7.9) - 8 - 0) or 0 or (1.5) + 5 * 3)\nprint(not (not ((0.2) / 1 + 3)))\n`,
};

for (const [name, source] of Object.entries(PROGRAMS)) {
  compare(name, source);
}

compare('public cross-file function', null, {
  'game.tsl': 'print(double(21))\nprint(add(2, 3))\n',
  'util.tsl': 'public function double(x):\n  return x * 2\npublic function add(a, b):\n  return a + b\n',
});

// Expression randomness: 2,000 expressions compare JS precedence and evaluation
// against the bytecode VM (mirrors the native compiler fuzz requirement).
test('fuzz expressions match Node evaluation', () => {
  let seed = 98765;
  function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
  const arith = ['+', '-', '*', '/', '%'];
  const cmp = ['<', '<=', '>', '>=', '==', '!='];
  function leaf() {
    const r = rnd();
    if (r < 0.25) return String(Math.floor(rnd() * 20));
    if (r < 0.4) return String(Math.floor(rnd() * 100) / 10);
    if (r < 0.5) return '0';
    return String(Math.floor(rnd() * 6));
  }
  function genExpr(d) {
    if (d <= 0 || rnd() < 0.28) return leaf();
    const r = rnd();
    if (r < 0.18) return '(' + genExpr(d - 1) + ')';
    if (r < 0.36) return genExpr(d - 1) + ' ' + cmp[Math.floor(rnd() * cmp.length)] + ' ' + genExpr(d - 1);
    return genExpr(d - 1) + ' ' + arith[Math.floor(rnd() * arith.length)] + ' ' + genExpr(d - 1);
  }
  function genLogical(d) {
    if (d <= 0 || rnd() < 0.35) return genExpr(2);
    const r = rnd();
    if (r < 0.2) return 'not (' + genLogical(d - 1) + ')';
    if (r < 0.3) return '(' + genLogical(d - 1) + ')';
    return genLogical(d - 1) + ' ' + (r < 0.65 ? 'and' : 'or') + ' ' + genLogical(d - 1);
  }
  const lines = [];
  for (let i = 0; i < 2000; i++) lines.push('print(' + genLogical(2) + ')');
  const source = lines.join('\n') + '\n';
  const nodeOut = runNode(source);
  const vmOut = runVm({ 'game.tsl': source });
  assert.equal(vmOut, nodeOut);
});

console.log(`\nAll ${passed} TSL conformance tests passed`);
