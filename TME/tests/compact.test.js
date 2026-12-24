import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { compactJavaScript } = require('../tme/src/build/compact-javascript');
const { compactShader, compactRuntimeShaders } = require('../tme/src/build/compact-shaders');
const root = fileURLToPath(new URL('../', import.meta.url));
const cases = {
  'comments, indentation and token boundaries': `
    // ordinary comment
    let total = 1; /* block comment */
    function add(value) { total += value; }
    add(2); report(total);
    function notice(){return /* Copyright inline notice */ 7} report(notice());
    let a = 1, b = 2;
    report(a + +b); report(a - -b); report(a / b / 2);
    report(1 .toString());
  `,
  'automatic semicolon insertion and newline comments': `
    function f() { return /* keep the newline\n */ { x: 1 }; }
    report(f());
    let a = 1, b = 3;
    a\n    ++b;
    report([a, b]);
    let async = 2;\nasync\nfunction g(){return 4}report([async,g()]);
  `,
  'strings, regex character classes and division': String.raw`
    const url = "https://example.test/a/*file*/";
    const regex = /https?:\/\/[^/]+\/[a-z/*]+/i;
    report([url, regex.test('http://test/abc'), /[/]/.test('/')]);
    if (true) /\/\*literal\*\//.test('/*literal*/') && report('regex');
    const obj = {return: 8}; report(obj.return / 2 / 2);
    report((9 + 3) / 4);
  `,
  'adjacent operators and lexical token boundaries': `
    let a=2,b=3;report([a + ++b,a++ + b,a - --b,a-- - b]);
    report([a + +b,a - -b,1 / /a/.test('a')]);
    report([1 .toString(),1e2 .toString(),2 ** 3,4 > 2,4 >= 2]);
    report([/a/ instanceof RegExp, typeof 4, void 0]);
    function f(){return /a/.test('a')}report(f());
  `,
  'generator yield, labels, class fields and newline-sensitive grammar': `
    function* f(){yield
{report('block')}yield 2}report([...f()]);
    let n=0;outer:for(let i=0;i<2;i++){for(let j=0;j<2;j++){n++;break
outer}}report(n);
    class Counter { x=1
 y=2
 sum(){return this.x+this.y} }report(new Counter().sum());
    const fns=[async (x)=>x+1];report(await fns[0](2));
  `,
  'template literals including nested interpolation': 'const x=3; const s=`  shader // unchanged\n /* raw */ ${`${x + 1} // nested`} ${(/}/).test("}") ? "yes" : "no"}  `; report(s);',
  'modern native JavaScript beyond the former VM subset': `
    class Counter { #n = 2; value(){return this.#n} }
    const a={x:1};const b={...a,y:2}; let {x,y}=b;
    const c = new Counter();report([c?.value(),x,y]);
    function* values(){yield 1;yield 2} report([...values()]);
    switch(x){case 1:report('one');break;default:report('other')}
  `,
  'Unicode, escaped strings and tagged template raw text': String.raw`
    let ชื่อ = 'ไทย';
    function tag(parts, x){return parts.raw[0]+x+parts.raw[1]}
    report([ชื่อ, "\u0e44\u0e17\u0e22", tag\`a\n\${2}z\`]);
  `.replaceAll('\\`', '`').replaceAll('\\${', '${'),
  'async functions, destructuring and native callbacks': `
    async function f(){return await Promise.resolve(3)}
    const [x,...rest]=[1,2,3];report([await f(),x,rest]);
    report(await Promise.all([1,2].map(async x=>x+1)));
  `
};
for (const [name, source] of Object.entries(cases)) {
  test('custom compactor preserves ' + name, async () => {
    const expected=[], actual=[];
    const run = (code, output) => vm.runInNewContext(`(async()=>{${code}\n})()`, { report: value => output.push(JSON.stringify(value)) }, { timeout: 2000 });
    await run(source,expected);await run(compactJavaScript(source),actual);
    assert.deepEqual(actual,expected);
  });
}

test('compactor reduces real runtime files and retains copyright notices', () => {
  let before=0,after=0;
  for (const name of ['runtime.js','runtime-webgl.js','runtime-webgpu.js']) {
    const source=fs.readFileSync(path.join(root,'tme/src/temf',name),'utf8');
    const output=compactJavaScript(source);
    assert.match(output,/Copyright \(C\) 2026 Time And Time Studio/);
    before+=Buffer.byteLength(source);after+=Buffer.byteLength(output);
  }
  assert.ok(after<before*0.8,`${before} -> ${after}`);
});

test('uncertain lexical boundaries keep the original source intact', () => {
  const source='const a = {x:8} / 2; // object/block ambiguity\n';
  assert.equal(compactJavaScript(source),source);
});

test('build comment removal also strips notices while preserving strings and ASI', async () => {
  const source = '/*! old notice */\nfunction f(){return /* Copyright old\n */ 7;}\nconst text="https://test/ /* data */"; // comment\nreport([f(),text]);';
  const output = compactJavaScript(source, { preserveNotices: false });
  assert.doesNotMatch(output, /old notice|Copyright old|\/\/ comment/);
  const expected = [], actual = [];
  vm.runInNewContext(source, { report: value => expected.push(JSON.stringify(value)) });
  vm.runInNewContext(output, { report: value => actual.push(JSON.stringify(value)) });
  assert.deepEqual(actual, expected);
});

test('module paths and import.meta are preserved for the native browser loader', () => {
  const source='  import { a } from "./a.js"; // comment\n export { a };\n import("./lazy.js");\n const url = import.meta.url;\n';
  const output=compactJavaScript(source);
  assert.match(output,/from\s*"\.\/a\.js"/);assert.match(output,/import\("\.\/lazy\.js"\)/);
  assert.match(output,/import.meta.url/);assert.doesNotMatch(output,/comment/);
});

test('actual TSL generator output has the same behavior after compaction', async t => {
  const siblingTslRoot=path.join(root,'../TSL/src');
  const tslRoot=fs.existsSync(siblingTslRoot)?siblingTslRoot:null;
  if(!tslRoot){t.skip('TSL checkout is not installed');return;}
  const {tokenize}=require(path.join(tslRoot,'lexer'));
  const {createParser}=require(path.join(tslRoot,'parser'));
  const {createGenerator}=require(path.join(tslRoot,'generator'));
  const {Program}=require(path.join(tslRoot,'ast'));
  for(const source of [
    'set total = 0\nfor x in [1, 2, 3]:\n  total = total + x\nprint(total)',
    'function add(a, b):\n  return a + b\n\nprint(add(5, 10))',
    'set obj = { x: 10, y: 20 }\nset items = [1, 2, 3]\nitems[0] = 7\nobj.x = items[0]\nitems.append(4)\nprint(obj.x)\nprint(items.length)',
    'set x = 0\nwhile x < 5:\n  x = x + 1\n  if x == 2:\n    continue\n  if x == 4:\n    break\n  print(x)',
    'set enabled = true\nif enabled and not false:\n  print("yes")\nelse:\n  print("no")',
    'public function add(a, b):\n  return a + b\n\nprint(add(2, 3))',
    'set ratio = { x: 8 } / 2\nprint(ratio)',
    'print("line\u2028separator\u2029text")'
  ]){
    const parser=createParser(tokenize(source,'fixture.tsl'),source,'fixture.tsl');
    const js=createGenerator(source,'fixture.tsl').generate(Program(parser.parseStatements(),{line:1,column:0}));
    const expected=[],actual=[],singleLineActual=[];
    const singleLine = compactJavaScript(js, { singleLine: true, generated: true });
    assert.doesNotMatch(singleLine.trimEnd(), /[\r\n\u2028\u2029]/);
    for(const [code,output] of [[js,expected],[compactJavaScript(js),actual],[singleLine,singleLineActual]]){
      const context=vm.createContext({console:{log:value=>output.push(JSON.stringify(value))}});
      vm.runInContext('globalThis.window=globalThis;\n'+code,context,{timeout:2000});
    }
    assert.deepEqual(actual,expected,source);
    assert.deepEqual(singleLineActual,expected,source);
  }
});


test('compactor removes unnecessary spaces and delimiter line breaks', () => {
  assert.equal(compactJavaScript('const value = 1 + 2;\nfunction f ( ) {\n return value * 2;\n}\n'),
    'const value=1+2;function f(){return value*2;}\n');
});


test('shader compaction preserves token boundaries and removes nested WGSL comments', () => {
  const shader='  fn main() -> f32 { /* outer /* inner */ tail */\n let x = 1.0; // comment\n return x + +2.0; } ';
  assert.equal(compactShader(shader),'fn main()->f32{let x=1.0;return x+ +2.0;}');
  assert.equal(compactShader('#version 300 es\nvoid main() {}'),'#version 300 es\nvoid main() {}');
  assert.equal(compactShader('fn main() { /* unfinished'),'fn main() { /* unfinished');
});

test('engine shader templates compact while game text and interpolations stay intact', () => {
  const source='const text = `  message // keep\n  `;\nconst rectVS = `  void main() { // remove\n gl_Position = vec4(1.0); } `;\nconst imgVS = `  ${value}  `;';
  const output=compactRuntimeShaders(source);
  assert.ok(output.includes('const text = `  message // keep\n  `;'));
  assert.ok(output.includes('const imgVS = `  ${value}  `;'));
  assert.ok(output.includes('const rectVS=`void main(){gl_Position=vec4(1.0);}`;'));
});

test('compacting engine shaders reduces size beyond JavaScript-only compaction', () => {
  for(const name of ['runtime-webgl.js','runtime-webgpu.js']) {
    const source=fs.readFileSync(path.join(root,'tme/src/temf',name),'utf8');
    assert.ok(Buffer.byteLength(compactJavaScript(compactRuntimeShaders(source)))<Buffer.byteLength(compactJavaScript(source)));
  }
});
