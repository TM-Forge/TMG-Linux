'use strict';

const { compactJavaScript } = require('./compact-javascript');

// The engine's literal GLSL/WGSL programs have no JavaScript interpolation.
// Compact these explicitly; arbitrary game strings/templates remain untouched.
function compactShader(source) {
  // Preserve preprocessing and escaped/string/interpolated data verbatim.
  if (/[#'"`\\]/.test(source) || source.includes('${')) return source;
  let text = '', position = 0;
  while (position < source.length) {
    if (source.startsWith('//', position)) {
      while (position < source.length && !/[\r\n]/.test(source[position])) position++;
      text += ' ';
    } else if (source.startsWith('/*', position)) {
      let depth = 1; position += 2;
      while (position < source.length && depth) {
        if (source.startsWith('/*', position)) { depth++; position += 2; }
        else if (source.startsWith('*/', position)) { depth--; position += 2; }
        else position++;
      }
      if (depth) return source;
      text += ' ';
    } else text += source[position++];
  }
  // Leave operator boundaries, numeric literals and identifier spelling intact.
  return compactJavaScript(text.replace(/\s+/g, ' ')).trim();
}

function compactRuntimeShaders(source) {
  return source.replace(/\bconst\s+(rectShaderCode|imageShaderCode|rectVS|rectFS|imgVS|imgFS)\s*=\s*`([^`]*)`\s*;/g,
    (declaration, name, shader) => {
      const compacted = compactShader(shader);
      return compacted.length < shader.length ? `const ${name}=\`${compacted}\`;` : declaration;
    });
}
module.exports = { compactShader, compactRuntimeShaders };
