# TSL Language Specification (strict profile)

TSL (Time and Time Studio Language) is a small indentation-based language that
compiles to JavaScript for the web preview and to TSL bytecode (`game.tslb`)
for the native runtime.  This document defines the language accepted by the
strict validator (`TSL/src/strict.js`).  Syntax and semantics of valid programs
are unchanged from the original parser/generator; the strict profile rejects
programs that previously compiled to broken or silently different JavaScript.

## 1. Source files

- Files use the `.tsl` extension and UTF-8 text.
- `#` starts a line comment.
- Blocks are introduced by `:` and indentation (spaces or tabs, consistent per
  block).  Each statement occupies its own line, though a single statement may
  also follow `:` on the same line (for example `if ready: return`); semicolons
  are not accepted.
- Every project requires `game.tsl`.  Other `.tsl` files are loaded after it in
  path order.  Root files named `temf.tsl`, `temf-webgpu.tsl` and
  `temf-webgl.tsl` are reserved by the web runtime.

## 2. Lexical rules

- Numbers are non-negative decimal integers or decimals.  Leading zeros such
  as `007` are errors.  Unary minus is not part of TSL; write `0 - 5`.
- Strings use single or double quotes.  Valid escapes are `\n`, `\t`, `\r`,
  `\\`, `\"` and `\'`.  Unknown escapes are errors.
- Identifiers match `[A-Za-z_][A-Za-z0-9_]*`.  JavaScript reserved words and
  JavaScript globals cannot be declared as TSL names.
- Object keys are bare identifiers (`{ name: "Alice" }`); string keys are
  rejected.  Duplicate keys in one literal are errors.

## 3. Statements and expressions

```
set name = expr             declare a variable (not a property/index)
name = expr                 reassign a declared variable
value.prop = expr           property assignment
value[index] = expr         element assignment
if cond: ... [else: ...]
while cond: ...
for i in range(n): ...      numeric loop, single argument
for item in expr: ...       iterate an array/string/object
function name(params): ...  function declaration
task name(params): ...      task (async function) declaration
public function name(...)   exported to the shared global project table
return [expr] | break | continue | pass
```

- Assignment is only `=`; `+=`, `-=`, `*=`, `/=` are errors.
- `set` only declares an identifier; `set p.x = 1` and `set a[0] = 1` are
  errors (declare the container first, then assign its member/index).
- `return`, `break` and `continue` must be inside a function/loop
  respectively.  A function body resets loop context.
- `public` functions may only be declared at the top level.  Public names must
  be unique across the project and are callable from any `.tsl` file.
- `in` is only valid in `for x in expr`.
- Known-type `==`/`!=` operands of different types (for example `1 == "1"`)
  are errors.  Other comparisons follow JavaScript semantics.

## 4. Scopes and names

- A name must be declared (`set`, parameter, loop variable, function) before
  it is read or assigned.  Using a variable before its `set` is an error.
- Re-declaring a name in the same scope is an error.  Nested blocks may shadow
  an outer variable.
- Parameters must be unique.  Function names, variable names and parameter
  names must not collide with JavaScript reserved words/globals, TSL
  built-ins, or TME engine APIs (`text`, `textWidth`, `image`, `key`,
  `audio`, `mouse`, `touch`, `min`, ...).
- Calling an undeclared function is an error.

## 5. Built-in and engine calls

Argument counts are checked against the documented signatures.

- Built-ins: `print(value, ...)`, `wait(ms?)` (statement only), math
  `abs sqrt pow floor ceil round min max sin cos tan log exp random`,
  and thread APIs `createThread(id, handler)`, `send(id, data, reply?)`,
  `listThreads()`, `stopThread(id)`.
- Engine: `rect(x,y,w,h,color,rotation?,scale?,alpha?)`,
  `image(src,x,y,rotation?,scale?,alpha?,cropX?,cropY?,cropEndX?,cropEndY?)`,
  `text(str,x,y,size,color?)`, `textWidth(str,size)`, `getCanvasSize()`,
  `key(name)`, `setGame(obj)`, `fps(value)`, `requestFullscreen()`,
  `exitFullscreen()`, `setFullscreenCallback(fn)`, `hasTabSwitched(reset?)`,
  `preload(resources)`, `checkpreload(reset?)`, `preloadfailed()`,
  `unload(path)`, `hitbox(x, y, boxX, boxY, boxWidth, boxHeight)`,
  `checkhit(ax, ay, aw, ah, bx, by, bw, bh)`.
- Engine namespaces: `audio.play/stop/pause/resume` and writable volume/mute
  properties, `mouse.down(0..2)`, `mouse.x/y`, `touch.down(0..3)`,
  `touch.x/y(0..3)`.
- `key("...")` accepts the documented Key Map names (case-insensitive),
  single characters and `F1`–`F12`.  Unknown names are errors.
- `mouse.down()` accepts constant button ids 0–2; `touch.*` accepts constant
  finger ids 0–3.
- `hitbox()` returns `true` when point `(x, y)` is inside
  `[boxX, boxX+boxWidth) x [boxY, boxY+boxHeight)` (finger/mouse hit test).
  `checkhit()` returns `true` when two position+size AABB boxes overlap;
  touching edges are `false`. Arguments must be numbers, box widths/heights
  must be positive when constant (checked by strict validation).
- Methods: only `value.append(item)`, engine namespace methods, and function
  properties defined by the project (`set obj = { f: myFn }` then `obj.f()`).
  `p.keys()` / `p.values()` are not available; iterate with `for k in p:`.
- `PI`, `range()` (outside `for i in range(n)`), `keys()`, `values()`,
  `type()`, `str()`, `int()`, `float()`, `bool()`, `input()` and
  `append()` as a free function are not available in TSL.
- `wait()` is valid only as a standalone expression statement; using it as a
  value (`set x = wait(5)`, `f(wait(5))`) is an error.

## 6. Threads

- `createThread(id, handler)` takes a function declared in the same file (or a
  variable aliasing such a function).  The handler runs in a Web Worker.
- The handler must be self-contained: it may use its parameters, local
  variables/functions, `reply`, `daw` and pure TSL built-ins, but referencing
  outer project variables, outer functions or engine APIs is an error.
- `daw` is only available inside a `createThread` handler.

## 7. Asset references and text

- Constant string paths are checked:
  - `image(path, ...)` must reference `.png`.
  - `audio.play(path, ...)` must reference `.wav`; type must be `"sfx"` or
    `"bgm"` when constant.
  - `unload(path)` and `preload(path)` accept `.png` or `.wav`; grouped
    `preload({ images: [...], audio: [...] })` enforces `.png` for images and
    `.wav` for audio.
- `text(str, ...)` and `textWidth(str, ...)` constant strings may contain only
  characters from the baked Kanit charset: ASCII U+0020–U+007E, Thai
  U+0E01–U+0E3A and U+0E3F–U+0E5B, plus newline/tab.  Characters outside the
  set in constant strings are compile errors; runtime fallback boxes apply to
  dynamic strings.
- Legacy project files (`.html`, `.css`, `.js`, `TME/`, `TSL/`) are ignored
  with a warning by the build; they are not part of TSL validation.

## 8. Diagnostics

Every error carries file, line, column, a message and a hint describing the
correct form.  Validation runs on whole projects for builds/exports and on the
current project for editor diagnostics.  If any error exists, no output is
written.  Diagnostics do not alter the JavaScript generated for valid code.
