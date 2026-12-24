/*
    TSL (Time and Time Studio Language)
    Copyright (C) 2026 Time And Time Studio

*/

'use strict';

const ErrorType = {
  LEXER: 'Lexer Error',
  PARSER: 'Parser Error',
  SEMANTIC: 'Semantic Error',
  GENERATOR: 'Generator Error',
};

function levenshtein(a, b) {
  const s = String(a || '').toLowerCase();
  const t = String(b || '').toLowerCase();
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function suggestSimilarName(name, candidates) {
  if (!name || !Array.isArray(candidates) || candidates.length === 0) return null;
  const maxDist = name.length <= 4 ? 1 : 2;
  let best = null;
  let bestDist = maxDist + 1;
  for (const cand of candidates) {
    if (!cand || cand === name) continue;
    const d = levenshtein(name, cand);
    if (d < bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  return best;
}

function getSourceLine(source, lineNum) {
  if (typeof source !== 'string') return '';
  const lines = source.split('\n');
  if (lineNum >= 1 && lineNum <= lines.length) {
    return lines[lineNum - 1];
  }
  return '';
}

function buildCodeSnippet(source, lineNum, column, width = 1) {
  if (typeof source !== 'string' || !lineNum || lineNum < 1) return '';
  const lines = source.split('\n');
  const start = Math.max(1, lineNum - 1);
  const end = Math.min(lines.length, lineNum + 1);
  const gutterW = String(end).length;
  const out = [];
  for (let ln = start; ln <= end; ln++) {
    const marker = ln === lineNum ? '>' : ' ';
    const num = String(ln).padStart(gutterW, ' ');
    out.push(`${marker} ${num} | ${lines[ln - 1]}`);
    if (ln === lineNum) {
      const col = Math.max(0, Number(column) || 0);
      const caret = '^'.repeat(Math.max(1, Math.min(20, width)));
      out.push(`  ${' '.repeat(gutterW)} | ${' '.repeat(col)}${caret}`);
    }
  }
  return out.join('\n');
}

function inferDiagnosticDetails(errorType, message, sourceLine, candidates = []) {
  const msg = String(message || '');
  const low = msg.toLowerCase();

  if (low.includes('colon') || low.includes("expected ':'")) {
    return {
      code: 'TSL101',
      hint: `Add ':' at the end of the block header (e.g. ${(sourceLine || '').trim()}:).`,
    };
  }
  if (low.includes('unterminated string') || low.includes('rparen') || low.includes('rbracket') || low.includes('rbrace') || low.includes('unclosed')) {
    return {
      code: 'TSL102',
      hint: 'Check that every opening quote (" or \') and bracket ((), [], {}) has a matching closing character.',
    };
  }
  if (low.includes('indent') || low.includes('dedent')) {
    return {
      code: 'TSL103',
      hint: 'Use consistent indentation (4 spaces per level) and avoid mixing tabs and spaces.',
    };
  }
  const undefMatch = msg.match(/(?:undefined|undeclared|unknown)\s+(?:variable|identifier|function)?\s*['"`]?([A-Za-z_][A-Za-z0-9_]*)['"`]?/i);
  if (undefMatch) {
    const badName = undefMatch[1];
    const similar = suggestSimilarName(badName, candidates);
    return {
      code: 'TSL201',
      hint: similar
        ? `Did you mean "${similar}"?`
        : `Declare "${badName}" first with "set ${badName} = ..." or check its spelling.`,
    };
  }
  if (low.includes('unexpected token')) {
    return {
      code: 'TSL104',
      hint: 'Check for a missing operator, missing ":", or misplaced keyword on this line.',
    };
  }
  const defaultCode = errorType === ErrorType.LEXER
    ? 'TSL100'
    : errorType === ErrorType.PARSER
      ? 'TSL105'
      : errorType === ErrorType.SEMANTIC
        ? 'TSL200'
        : 'TSL300';
  return {
    code: defaultCode,
    hint: 'Review the highlighted line and syntax near the cursor.',
  };
}

class TSL extends Error {
  constructor(errorType, message, filename, line, column, sourceLine, hint, code) {
    super(message);
    const details = inferDiagnosticDetails(errorType, message, sourceLine);
    this.errorType = errorType;
    this.code = code || details.code;
    this.hint = hint || details.hint;
    this.filename = filename;
    this.line = line;
    this.column = column;
    this.sourceLine = sourceLine;
    this.stack = new Error(message).stack;
  }
}

class LexerError extends TSL {
  constructor(message, filename, line, column, sourceLine, hint, code) {
    super(ErrorType.LEXER, message, filename, line, column, sourceLine, hint, code);
    this.name = 'LexerError';
  }
}

class ParserError extends TSL {
  constructor(message, filename, line, column, sourceLine, hint, code) {
    super(ErrorType.PARSER, message, filename, line, column, sourceLine, hint, code);
    this.name = 'ParserError';
  }
}

class ValidationError extends TSL {
  constructor(message, filename, line, column, sourceLine, hint, code) {
    super(ErrorType.SEMANTIC, message, filename, line, column, sourceLine, hint, code);
    this.name = 'ValidationError';
  }
}

class GeneratorError extends TSL {
  constructor(message, filename, line, column, sourceLine, hint, code) {
    super(ErrorType.GENERATOR, message, filename, line, column, sourceLine, hint, code);
    this.name = 'GeneratorError';
  }
}

function formatDiagnostic(err, source, candidates = []) {
  const line = (err && err.line) || 1;
  const column = (err && err.column) || 0;
  const sourceLine = (err && err.sourceLine) || getSourceLine(source, line);
  const inferred = inferDiagnosticDetails(err && err.errorType, err && err.message, sourceLine, candidates);
  const code = (err && err.code) || inferred.code;
  const hint = (err && err.hint && candidates.length === 0) ? err.hint : (inferred.hint || (err && err.hint) || '');
  const snippet = buildCodeSnippet(source, line, column);
  return {
    type: 'error',
    code,
    file: (err && err.filename) || 'main.tsl',
    line,
    column,
    message: (err && err.message) || String(err),
    hint,
    sourceLine,
    snippet,
  };
}

module.exports = {
  ErrorType,
  TSL,
  LexerError,
  ParserError,
  ValidationError,
  GeneratorError,
  getSourceLine,
  buildCodeSnippet,
  suggestSimilarName,
  inferDiagnosticDetails,
  formatDiagnostic,
};
