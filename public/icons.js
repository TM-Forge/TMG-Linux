// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

// Shared pixel-style SVG icon set. No emoji anywhere in the app - every icon
// here is a small inline SVG string using currentColor, so icons pick up
// whatever color the surrounding element/CSS class sets.
(function () {
  function svg(inner, viewBox) {
    return '<svg class="icon-svg" viewBox="' + (viewBox || '0 0 16 16') +
      '" width="1em" height="1em" fill="none" ' +
      'shape-rendering="crispEdges">' + inner + '</svg>';
  }

  const ICONS = {
    // Explorer: folder / generic file / typed files (all files use same icon)
    folder: svg('<path d="M1 3h5l1.5 1.5H15v9H1z" fill="currentColor"/>'),
    folderOpen: svg('<path d="M1 3h5l1.5 1.5H15l-1.5 8H2.5z" fill="currentColor"/>'),
    file: svg('<path d="M3 1h7l3 3v11H3z" fill="none" stroke="currentColor" stroke-width="1.2"/>' +
      '<path d="M10 1v3h3" fill="none" stroke="currentColor" stroke-width="1.2"/>'),

    // Tree expand/collapse: square box with + (collapsed) / - (expanded).
    // Perfectly centered in the 16px box so the guide tick meets its
    // left edge exactly on the row's mid-line.
    boxPlus: svg('<rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
      '<path d="M8 5v6M5 8h6" fill="none" stroke="currentColor" stroke-width="1.5"/>'),
    boxMinus: svg('<rect x="2.5" y="2.5" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
      '<path d="M5 8h6" fill="none" stroke="currentColor" stroke-width="1.5"/>'),

    // Status / diagnostics
    check: svg('<path d="M2 8l4 4 8-8" fill="none" stroke="currentColor" stroke-width="2"/>'),
    close: svg('<path d="M3 3l10 10M13 3L3 13" fill="none" stroke="currentColor" stroke-width="2"/>'),
    warning: svg('<path d="M8 1L1 14h14z" fill="none" stroke="currentColor" stroke-width="1.3"/>' +
      '<rect x="7.3" y="6" width="1.4" height="4.5" fill="currentColor"/>' +
      '<rect x="7.3" y="11.2" width="1.4" height="1.4" fill="currentColor"/>'),
    refresh: svg('<path d="M13 3v4h-4" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
      '<path d="M13 7a5 5 0 1 0-1.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6"/>'),
    dot: svg('<rect x="5" y="5" width="6" height="6" fill="currentColor"/>'),
    arrowRight: svg('<path d="M2 8h11M9 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6"/>')
  };

  window.Icons = ICONS;
})();
