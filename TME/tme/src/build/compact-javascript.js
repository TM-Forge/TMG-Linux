'use strict';

// A conservative JavaScript text compactor, written for TME. It never renames
// bindings or rewrites expressions. Statement-sensitive newlines are retained
// for automatic semicolon insertion; literal contents (including shader templates) are exact.
// TME's engine and TSL-generated sources use explicit statement terminators.
// Other user JavaScript retains ASI-sensitive line breaks. TSL has no regex
// literals, so '/' in generated code always means division (even after '}').
function compactJavaScript(source, { singleLine = false, generated = false, preserveNotices = true } = {}) {
  let position = 0;
  const idStart = c => c !== undefined && /[$_\p{ID_Start}]/u.test(c);
  const idPart = c => c !== undefined && /[$\u200c\u200d\p{ID_Continue}]/u.test(c);
  const punctuators = ['>>>=','===','!==','>>>','**=','<<=','>>=','&&=','||=','??=','=>','==','!=','<=','>=','++','--','&&','||','??','+=','-=','*=','/=','%=','**','<<','>>','&=','|=','^=','...','?.'];
  const prefixWords = new Set(['return','throw','case','delete','void','typeof','new','in','instanceof','yield','await','else','do']);
  const controlWords = new Set(['if','while','for','with','switch','catch']);
  const ambiguous = Symbol('ambiguous JavaScript lexical goal');
  function quoted(quote) {
    position++;
    while (position < source.length) {
      const c = source[position++];
      if (c === '\\') { if (source[position] === '\r' && source[position + 1] === '\n') position++; position++; }
      else if (c === quote) return;
      else if (/[\r\n\u2028\u2029]/.test(c)) throw ambiguous;
    }
    throw ambiguous;
  }
  function template() {
    position++;
    while (position < source.length) {
      const c = source[position++];
      if (c === '\\') { position++; continue; }
      if (c === '`') return;
      if (c === '$' && source[position] === '{') { position++; scan(true); }
    }
    throw ambiguous;
  }
  function regex() {
    position++; let inClass = false;
    while (position < source.length) {
      const c = source[position++];
      if (c === '\\') { position++; continue; }
      if (/[\r\n\u2028\u2029]/.test(c)) throw ambiguous;
      if (c === '[') inClass = true;
      if (c === ']') inClass = false;
      if (c === '/' && !inClass) { while (idPart(source[position])) position++; return; }
    }
    throw ambiguous;
  }
  function scan(interpolation = false) {
    const tokens = [], parens = [];
    let regexGoal = true, previous = '', braces = 0;
    while (position < source.length) {
      const start = position, c = source[position];
      if (/\s/u.test(c)) {
        do { position++; } while (position < source.length && /\s/u.test(source[position]));
        tokens.push({ type: 'space', text: source.slice(start, position) }); continue;
      }
      if (source.startsWith('//', position) || (position === 0 && source.startsWith('#!'))) {
        while (position < source.length && !/[\r\n\u2028\u2029]/.test(source[position])) position++;
        tokens.push({ type: start === 0 && c === '#' ? 'notice' : 'space', text: c === '#' ? source.slice(start, position) : ' ' }); continue;
      }
      if (source.startsWith('/*', position)) {
        const end = source.indexOf('*/', position + 2); if (end < 0) throw ambiguous;
        position = end + 2; const comment = source.slice(start, position);
        const preserve = preserveNotices && (/^\/\*!/.test(comment) || /@license|@preserve|copyright/i.test(comment));
        tokens.push({ type: preserve ? 'notice' : 'space', text: preserve ? comment : /[\r\n\u2028\u2029]/.test(comment) ? '\n' : ' ' }); continue;
      }
      let type = 'punct', value;
      if (c === '"' || c === "'") { quoted(c); type = 'literal'; regexGoal = false; }
      else if (c === '`') { template(); type = 'literal'; regexGoal = false; }
      else if (c === '/') {
        if (!generated && regexGoal === null) throw ambiguous;
        if (!generated && regexGoal) { regex(); type = 'regex'; regexGoal = false; }
        else { position += source[position + 1] === '=' ? 2 : 1; regexGoal = true; }
      } else if (idStart(c)) {
        position++; while (idPart(source[position])) position++;
        value = source.slice(start, position); type = 'word'; regexGoal = prefixWords.has(value);
      } else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(source[position + 1] || ''))) {
        // Numeric token contents are never changed. The browser validates the
        // full language grammar; this scanner only needs token boundaries.
        position++;
        while (position < source.length && /[\w.]/.test(source[position])) {
          const n = source[position++];
          if ((n === 'e' || n === 'E') && /[+-]/.test(source[position] || '')) position++;
        }
        type = 'number'; regexGoal = false;
      } else {
        if (c === '\\' || c === '#') throw ambiguous; // escaped/private identifiers: keep source intact
        value = punctuators.find(item => source.startsWith(item, position)) || c; position += value.length;
        if (value === '(') { parens.push(controlWords.has(previous)); regexGoal = true; }
        else if (value === ')') regexGoal = parens.pop() || false;
        else if (value === '{') { braces++; regexGoal = true; }
        else if (value === '}') {
          if (interpolation && braces === 0) return tokens;
          braces--; regexGoal = null; // object/block distinction requires a parser
        } else regexGoal = ![']','++','--','.','?.'].includes(value);
      }
      const text = source.slice(start, position); tokens.push({ type, text }); previous = value ?? text;
    }
    if (interpolation) throw ambiguous;
    return tokens;
  }
  try {
    const tokens = scan();
    function needsSpace(left, right) {
      if (!left) return false;
      const a = left.text, b = right.text;
      const last = a[a.length - 1], first = b[0];
      if ((left.type === 'word' || left.type === 'number') &&
          (right.type === 'word' || right.type === 'number')) return true;
      if (left.type === 'number' && first === '.') return true;
      if (left.type === 'regex' && idPart(first)) return true;
      // Keep operators distinct: + +, - --, / /regex/, > >=, etc.
      if ((last === '/' && (first === '/' || first === '*')) ||
          (last === '*' && first === '/') || (last === '.' && first === '.') ||
          (last === '<' && first === '!') || (a.endsWith('--') && first === '>')) return true;
      if (left.type === 'punct') {
        const joined = a + b;
        if (punctuators.some(op => op.length > a.length && op.startsWith(a) && joined.startsWith(op))) return true;
      }
      return false;
    }
    let result = '', space = '', previous = null;
    for (const token of tokens) {
      if (token.type === 'space') { space += token.text; continue; }
      if (space && result) {
        const newline = /[\r\n\u2028\u2029]/.test(space);
        // These delimiters cannot finish an unterminated statement at this
        // boundary. Preserve every other line break for ASI/restricted grammar.
        const removableLine = previous.type === 'punct' && [';', '{', '(', '[', ','].includes(previous.text)
          || token.type === 'punct' && ['}', ')', ']'].includes(token.text);
        if (!singleLine && newline && !removableLine) result += '\n';
        else if (needsSpace(previous, token)) result += ' ';
      }
      result += singleLine && token.type === 'notice'
        ? token.text.replace(/[\r\n\u2028\u2029]+/g, ' ') : token.text;
      previous = token; space = '';
    }
    if (singleLine && /[\r\n\u2028\u2029]/.test(result)) {
      throw new Error('Script contains a multiline literal; compact its contents before single-line output.');
    }
    return result.trimEnd() + '\n';
  } catch (error) {
    // An uncertain regex/division boundary or newer lexical feature must not
    // damage valid JavaScript. Return this file verbatim instead.
    if (error === ambiguous) {
      if (singleLine) throw new Error('Script cannot be safely compacted to a single line.');
      return source;
    }
    throw error;
  }
}
module.exports = { compactJavaScript };
