// Owner: Time And Time Studio
// Minimal Markdown → safe HTML renderer for bundled docs/*.md files.
'use strict';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function safeUrl(url) {
  const value = String(url || '').trim();
  if (/^(https?:|mailto:|#|\/|\.{1,2}\/)/i.test(value) || /^[\w./-]+$/.test(value)) return value;
  return '#';
}

function renderInline(text) {
  const source = String(text == null ? '' : text);
  const parts = source.split(/(`[^`]*`)/g);
  return parts.map(part => {
    if (part.length >= 2 && part.startsWith('`') && part.endsWith('`')) {
      return '<code>' + escapeHtml(part.slice(1, -1)) + '</code>';
    }
    let html = escapeHtml(part);
    html = html.replace(/&lt;((?:https?:\/\/|mailto:)[^\s&]+)&gt;/g, (_, url) =>
      '<a href="' + safeUrl(url) + '" target="_blank" rel="noopener">' + url + '</a>');
    html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) =>
      '<a href="' + safeUrl(url) + '">' + label + '</a>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    return html;
  }).join('');
}

function splitTableRow(line) {
  let value = line.trim();
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|')) value = value.slice(0, -1);
  return value.split('|').map(cell => cell.trim());
}

function isTableSeparator(line) {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

function isBlockStart(line, nextLine) {
  return /^#{1,4}\s+/.test(line) ||
    /^```/.test(line) ||
    /^>\s?/.test(line) ||
    /^\s*[-*]\s+/.test(line) ||
    /^\s*\d+\.\s+/.test(line) ||
    /^---+$/.test(line.trim()) ||
    (line.includes('|') && nextLine !== undefined && isTableSeparator(nextLine));
}

function renderMarkdown(markdown) {
  const lines = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    // Fenced code block
    if (/^```/.test(line.trim())) {
      const code = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) code.push(lines[i++]);
      if (i < lines.length) i++;
      out.push('<div class="code-block">' + escapeHtml(code.join('\n')) + '</div>');
      continue;
    }

    // Headings (# maps to h2 so the docs topic dropdown sees every section)
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length === 1 ? 2 : heading[1].length;
      out.push(`<h${level}>` + renderInline(heading[2].trim()) + `</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim())) {
      out.push('<hr>');
      i++;
      continue;
    }

    // Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(splitTableRow(lines[i++]));
      let html = '<table><thead><tr>' + header.map(cell => '<th>' + renderInline(cell) + '</th>').join('') + '</tr></thead><tbody>';
      for (const row of rows) {
        html += '<tr>' + header.map((_, idx) => '<td>' + renderInline(row[idx] || '') + '</td>').join('') + '</tr>';
      }
      out.push(html + '</tbody></table>');
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''));
      out.push('<blockquote>' + renderInline(quote.join(' ')) + '</blockquote>');
      continue;
    }

    // Lists (support one level of nested bullets as well)
    if (/^\s*(?:[-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items = [];
      while (i < lines.length) {
        const current = lines[i];
        const itemMatch = /^(\s*)(?:[-*]|\d+\.)\s+(.*)$/.exec(current);
        if (itemMatch) {
          items.push({ indent: itemMatch[1].replace(/\t/g, '  ').length, text: itemMatch[2] });
          i++;
          continue;
        }
        if (!current.trim()) {
          // A blank line ends the list only when the next line is not a list item.
          if (i + 1 < lines.length && /^\s*(?:[-*]|\d+\.)\s+/.test(lines[i + 1])) { i++; continue; }
          break;
        }
        if (!isBlockStart(current, lines[i + 1]) && items.length) {
          items[items.length - 1].text += ' ' + current.trim();
          i++;
          continue;
        }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      const baseIndent = items.length ? Math.min(...items.map(item => item.indent)) : 0;
      let html = `<${tag}>`;
      let nested = false;
      for (const item of items) {
        if (item.indent > baseIndent) {
          if (!nested) { html += '<ul>'; nested = true; }
          html += '<li>' + renderInline(item.text) + '</li>';
        } else {
          if (nested) { html += '</ul>'; nested = false; }
          html += '<li>' + renderInline(item.text) + '</li>';
        }
      }
      if (nested) html += '</ul>';
      html += `</${tag}>`;
      out.push(html);
      continue;
    }

    // Paragraph
    const paragraph = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i], lines[i + 1])) {
      paragraph.push(lines[i].trim());
      i++;
    }
    out.push('<p>' + renderInline(paragraph.join(' ')) + '</p>');
  }
  return out.join('\n');
}

function renderMarkdownDocument(markdown, title) {
  return { title: title || 'Docs', html: renderMarkdown(markdown) };
}

module.exports = { escapeHtml, renderInline, renderMarkdown, renderMarkdownDocument };
