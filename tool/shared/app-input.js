// Owner: Time And Time Studio
// Keep right-click in the app. Custom Explorer/canvas handlers still run.
document.addEventListener('contextmenu', event => event.preventDefault(), true);

// Files enter through the app's Import/Open buttons only.
for (const type of ['dragenter', 'dragover', 'drop']) {
  document.addEventListener(type, event => {
    const transfer = event.dataTransfer;
    if (!transfer || (!Array.from(transfer.types || []).includes('Files') && !transfer.files?.length)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (type !== 'drop') transfer.dropEffect = 'none';
  }, true);
}
