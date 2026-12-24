// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const tslCompiler = require('./tsl-compiler');

function buildSymbols(projectPath, source, filename) {
  try {
    const { ast } = tslCompiler.compileTSL(projectPath, source, filename);
    const symbols = [];
    const scopes = [];
    let currentScope = { type: 'global', symbols: [], parent: null };
    scopes.push(currentScope);

    extractSymbols(ast, currentScope, symbols, scopes);

    return { symbols, scopes };
  } catch (err) {
    return { symbols: [], scopes: [], error: err.message || 'Failed to build symbols' };
  }
}

function extractSymbols(node, scope, symbols, scopes) {
  if (!node || typeof node !== 'object') return;

  switch (node.type) {
    case 'Program':
      for (const stmt of (node.body || [])) {
        extractSymbols(stmt, scope, symbols, scopes);
      }
      break;

    case 'SetStatement':
    case 'Assignment':
      if (node.left && node.left.type === 'Identifier') {
        symbols.push({
          name: node.left.name,
          type: 'variable',
          line: node.left.location ? node.left.location.line : 0,
          column: node.left.location ? node.left.location.column : 0,
          scope: scope
        });
        scope.symbols.push({ name: node.left.name, type: 'variable' });
      }
      if (node.right) {
        extractSymbols(node.right, scope, symbols, scopes);
      }
      break;

    case 'FunctionDeclaration':
      symbols.push({
        name: node.name.name || node.name,
        type: 'function',
        line: node.location ? node.location.line : 0,
        column: node.location ? node.location.column : 0,
        isPublic: node.isPublic || false,
        parameters: (node.parameters || []).map(p => ({ name: p.name || p, line: 0 }))
      });
      scope.symbols.push({ name: node.name.name || node.name, type: 'function' });

      if (node.body) {
        const funcScope = { type: 'function', symbols: [], parent: scope };
        scopes.push(funcScope);
        for (const stmt of node.body) {
          extractSymbols(stmt, funcScope, symbols, scopes);
        }
        scopes.pop();
      }
      break;

    case 'ForStatement':
      if (node.variable && node.variable.type === 'Identifier') {
        symbols.push({
          name: node.variable.name,
          type: 'variable',
          line: node.variable.location ? node.variable.location.line : 0,
          column: node.variable.location ? node.variable.location.column : 0,
          scope: scope
        });
        scope.symbols.push({ name: node.variable.name, type: 'variable' });
      }
      if (node.body) {
        for (const stmt of node.body) {
          extractSymbols(stmt, scope, symbols, scopes);
        }
      }
      break;

    case 'ObjectExpression':
      if (node.properties) {
        for (const prop of node.properties) {
          if (prop.key && prop.key.name) {
            symbols.push({
              name: prop.key.name,
              type: 'property',
              line: prop.key.location ? prop.key.location.line : 0,
              column: prop.key.location ? prop.key.location.column : 0,
              scope: scope
            });
          }
          if (prop.value) {
            extractSymbols(prop.value, scope, symbols, scopes);
          }
        }
      }
      break;

    case 'ArrayExpression':
      if (node.elements) {
        for (const elem of node.elements) {
          extractSymbols(elem, scope, symbols, scopes);
        }
      }
      break;

    case 'IfStatement':
      if (node.consequent) {
        for (const stmt of (node.consequent.body || [node.consequent])) {
          extractSymbols(stmt, scope, symbols, scopes);
        }
      }
      if (node.alternate) {
        for (const stmt of (node.alternate.body || [node.alternate])) {
          extractSymbols(stmt, scope, symbols, scopes);
        }
      }
      break;

    case 'WhileStatement':
      if (node.body) {
        for (const stmt of (node.body.body || [node.body])) {
          extractSymbols(stmt, scope, symbols, scopes);
        }
      }
      break;

    case 'CallExpression':
      if (node.callee) {
        extractSymbols(node.callee, scope, symbols, scopes);
      }
      if (node.arguments) {
        for (const arg of node.arguments) {
          extractSymbols(arg, scope, symbols, scopes);
        }
      }
      break;

    case 'MemberExpression':
      if (node.object) {
        extractSymbols(node.object, scope, symbols, scopes);
      }
      if (node.property) {
        extractSymbols(node.property, scope, symbols, scopes);
      }
      break;

    case 'BinaryExpression':
      if (node.left) {
        extractSymbols(node.left, scope, symbols, scopes);
      }
      if (node.right) {
        extractSymbols(node.right, scope, symbols, scopes);
      }
      break;

    case 'UnaryExpression':
      if (node.argument) {
        extractSymbols(node.argument, scope, symbols, scopes);
      }
      break;
  }
}

function getCompletionAtPosition(symbols, position) {
  const text = '';
  const matches = symbols.filter(sym =>
    sym.type !== 'property' &&
    position >= sym.line - 1
  );

  return matches.map(sym => ({
    label: sym.name,
    kind: sym.type === 'function' ? 'function' : 'variable',
    detail: sym.type === 'function' ? `function(${(sym.parameters || []).map(p => p.name).join(', ')})` : ''
  }));
}

module.exports = { buildSymbols, getCompletionAtPosition };
