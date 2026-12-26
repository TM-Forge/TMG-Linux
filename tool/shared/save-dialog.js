// Owner: Time And Time Studio
// Date: 2026-09-29 09:52 +0700

// Save-to-project dialog shared by every built-in tool (pixel, tile map).
//
// The open project is resolved in this order: the parent window when the
// tool is embedded (that window's own project, including "none open"),
// then the server's record of what the studio opened. The
// dialog asks for a folder inside that project (plus a file name when a
// single file is being saved) and writes through the studio's own API:
//   text   -> POST /api/files/write   (resolveSafe sandbox)
//   binary -> POST /api/files/upload   (resolveSafe sandbox)
// opts.files = [{name, blob}, ...] saves every item into the chosen folder
// as 1.png, 2.png, ... (the name row is hidden). There is no download
// fallback: with no project open the Save button stays disabled.

(function () {
  "use strict";

  var STYLE_ID = "tmg-save-dialog-style";

  // Server-side record of the studio's open project — the only value that
  // is correct no matter which tab, window or origin the tool runs in.
  var serverProject = "";
  function fetchServerProject() {
    return fetch("/api/project/current")
      .then(function (r) { return r.json(); })
      .then(function (d) {
        serverProject = d && d.path ? String(d.path) : "";
        return serverProject;
      });
  }
  fetchServerProject().catch(function () {});

  function projectPath() {
    // Embedded in the studio: that window is the truth for this window —
    // it knows which project is open and also when nothing is open.
    if (window.parent && window.parent !== window) {
      try {
        if ("currentProjectPath" in window.parent) {
          return String(window.parent.currentProjectPath || "");
        }
      } catch (e) {
        // Cross-origin parent: fall through to the other sources.
      }
    }
    return serverProject;
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        resolve(String(fr.result).split(",")[1] || "");
      };
      fr.onerror = function () {
        reject(new Error("could not read the file"));
      };
      fr.readAsDataURL(blob);
    });
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      "#tmg-save-overlay{position:fixed;inset:0;z-index:9999;display:flex;",
      "align-items:center;justify-content:center;background:rgba(0,0,0,.62);",
      "font-family:'JetBrains Mono',monospace;font-size:13px;",
      "user-select:none;-webkit-user-select:none;}",
      "#tmg-save-overlay .tmg-save-box{width:min(430px,92vw);background:#252526;",
      "border:1px solid #3c3c3c;box-shadow:0 14px 40px rgba(0,0,0,.6);}",
      "#tmg-save-overlay .tmg-save-hd{display:flex;align-items:center;",
      "justify-content:space-between;padding:9px 12px;border-bottom:1px solid #3c3c3c;",
      "background:#2d2d30;color:#d4d4d4;font-weight:700;letter-spacing:.4px;}",
      "#tmg-save-overlay .tmg-save-x{position:relative;display:inline-flex;align-items:center;justify-content:center;",
      "width:26px;height:26px;flex-shrink:0;background:transparent;border:1px solid transparent;",
      "color:#969696;font-size:0;line-height:0;cursor:pointer;padding:0;}",
      "#tmg-save-overlay .tmg-save-x::before,#tmg-save-overlay .tmg-save-x::after{content:\"\";position:absolute;",
      "top:50%;left:50%;width:13px;height:2px;background:currentColor;",
      "transform:translate(-50%,-50%) rotate(45deg);pointer-events:none;}",
      "#tmg-save-overlay .tmg-save-x::after{transform:translate(-50%,-50%) rotate(-45deg);}",
      "#tmg-save-overlay .tmg-save-x:hover{background:#37373d;border-color:#3c3c3c;color:#ff8c00;}",
      "#tmg-save-overlay .tmg-save-bd{padding:12px;}",
      "#tmg-save-overlay label{display:block;color:#969696;margin:0 0 4px;}",
      "#tmg-save-overlay input{width:100%;background:#1e1e1e;border:1px solid #3c3c3c;",
      "color:#d4d4d4;padding:7px 8px;font:inherit;user-select:text;-webkit-user-select:text;}",
      "#tmg-save-overlay input:focus{outline:none;border-color:#ff8c00;}",
      "#tmg-save-overlay .tmg-save-row{margin-bottom:10px;}",
      "#tmg-save-overlay .tmg-save-proj{margin:-4px 0 10px;color:#969696;font-size:11px;",
      "word-break:break-all;}",
      "#tmg-save-overlay .tmg-save-files{max-height:110px;overflow:auto;border:1px solid #3c3c3c;",
      "background:#1e1e1e;color:#d4d4d4;padding:6px 8px;word-break:break-all;}",
      "#tmg-save-overlay .tmg-save-files div{padding:1px 0;}",
      "#tmg-save-overlay .tmg-folders{max-height:150px;overflow:auto;border:1px solid #3c3c3c;",
      "background:#1e1e1e;}",
      "#tmg-save-overlay .tmg-folders button{display:block;width:100%;text-align:left;",
      "background:none;border:0;border-bottom:1px solid #2d2d30;color:#d4d4d4;",
      "padding:6px 8px;font:inherit;cursor:pointer;}",
      "#tmg-save-overlay .tmg-folders button:hover{background:#37373d;color:#ff8c00;}",
      "#tmg-save-overlay .tmg-folders .tmg-folders-none{padding:8px;color:#969696;}",
      "#tmg-save-overlay .tmg-save-status{min-height:16px;margin-top:8px;color:#969696;}",
      "#tmg-save-overlay .tmg-save-status.ok{color:#7bd88f;}",
      "#tmg-save-overlay .tmg-save-status.err{color:#ff4d3d;}",
      "#tmg-save-overlay .tmg-save-ft{display:flex;gap:8px;justify-content:flex-end;",
      "padding:10px 12px;border-top:1px solid #3c3c3c;background:#2d2d30;}",
      "#tmg-save-overlay .tmg-save-ft button{font:inherit;padding:6px 14px;cursor:pointer;",
      "background:#252526;border:1px solid #3c3c3c;color:#d4d4d4;}",
      "#tmg-save-overlay .tmg-save-ft button:hover{border-color:#969696;}",
      "#tmg-save-overlay .tmg-save-ft .tmg-primary{background:#ff8c00;border-color:#ff8c00;",
      "color:#1e1e1e;font-weight:700;}",
      "#tmg-save-overlay .tmg-save-ft .tmg-primary:hover{background:#ffb03b;border-color:#ffb03b;}",
      "#tmg-save-overlay .tmg-save-ft button:disabled{opacity:.45;cursor:default;}"
    ].join("");
    var style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  }

  function listFolders(project, folder) {
    return fetch(
      "/api/files/list?project=" +
        encodeURIComponent(project) +
        "&path=" +
        encodeURIComponent(folder)
    )
      .then(function (r) {
        return r.json();
      })
      .then(function (data) {
        return (data.entries || []).filter(function (e) {
          return e.type === "folder";
        });
      });
  }

  function open(options) {
    var opts = options || {};
    var files = Array.isArray(opts.files) && opts.files.length ? opts.files.slice() : null;
    var filename = String(opts.filename || "export.txt");
    var blob = opts.blob || null;
    var text = typeof opts.text === "string" ? opts.text : null;
    var project = projectPath();

    injectStyles();

    var old = document.getElementById("tmg-save-overlay");
    if (old) old.remove();

    var overlay = document.createElement("div");
    overlay.id = "tmg-save-overlay";
    overlay.innerHTML =
      '<div class="tmg-save-box" role="dialog" aria-modal="true">' +
      '<div class="tmg-save-hd"><span class="tmg-save-title"></span>' +
      '<button class="tmg-save-x" type="button" aria-label="Close">&times;</button></div>' +
      '<div class="tmg-save-bd">' +
      '<div class="tmg-save-proj"></div>' +
      '<div class="tmg-save-row tmg-save-namerow"><label for="tmg-save-name">File name</label>' +
      '<input id="tmg-save-name" type="text" spellcheck="false"></div>' +
      '<div class="tmg-save-row tmg-save-filesrow" hidden><label>Files</label>' +
      '<div class="tmg-save-files"></div></div>' +
      '<div class="tmg-save-row"><label for="tmg-save-folder">Folder inside project</label>' +
      '<input id="tmg-save-folder" type="text" spellcheck="false" placeholder="(project root)"></div>' +
      '<div class="tmg-save-row"><label>Folders</label>' +
      '<div class="tmg-folders"><div class="tmg-folders-none">Loading...</div></div></div>' +
      '<div class="tmg-save-status"></div>' +
      "</div>" +
      '<div class="tmg-save-ft">' +
      '<button type="button" class="tmg-cancel">Cancel</button>' +
      '<button type="button" class="tmg-primary tmg-savego">Save</button>' +
      "</div></div>";
    document.body.appendChild(overlay);

    overlay.querySelector(".tmg-save-title").textContent = opts.title || "Save to project";
    var nameInput = overlay.querySelector("#tmg-save-name");
    var nameRow = overlay.querySelector(".tmg-save-namerow");
    var filesRow = overlay.querySelector(".tmg-save-filesrow");
    var folderInput = overlay.querySelector("#tmg-save-folder");
    var foldersBox = overlay.querySelector(".tmg-folders");
    var statusEl = overlay.querySelector(".tmg-save-status");
    var saveBtn = overlay.querySelector(".tmg-primary");

    if (files) {
      // Multi-file export: 1.png, 2.png, ... — no name row, just the list.
      nameRow.hidden = true;
      filesRow.hidden = false;
      var filesBox = overlay.querySelector(".tmg-save-files");
      files.forEach(function (f) {
        var line = document.createElement("div");
        line.textContent = f.name;
        filesBox.appendChild(line);
      });
    } else {
      nameInput.value = filename;
    }
    // Optional starting folder (e.g. where this project was saved last
    // time); cleared to the project root when absent.
    folderInput.value = opts.folder ? String(opts.folder).replace(/^\/+|\/+$/g, "") : "";

    function setStatus(msg, cls) {
      statusEl.textContent = msg || "";
      statusEl.className = "tmg-save-status" + (cls ? " " + cls : "");
    }

    function close() {
      overlay.remove();
      document.removeEventListener("keydown", onKey, true);
    }

    // Escape does not close the dialog — only Cancel and the X do. Enter
    // in the file name row still runs Save.
    function onKey(e) {
      if (e.key === "Enter" && document.activeElement === nameInput) {
        e.preventDefault();
        if (!saveBtn.disabled) saveBtn.click();
      }
    }
    document.addEventListener("keydown", onKey, true);

    function currentFolder() {
      return folderInput.value.trim().replace(/^\/+|\/+$/g, "");
    }

    function filePath(name) {
      var folder = currentFolder();
      return folder ? folder + "/" + name : name;
    }

    function targetPath() {
      return filePath(nameInput.value.trim());
    }

    function renderFolders(entries) {
      foldersBox.innerHTML = "";
      var folder = currentFolder();
      if (folder) {
        var up = document.createElement("button");
        up.type = "button";
        up.textContent = "../";
        up.addEventListener("click", function () {
          var parts = folder.split("/");
          parts.pop();
          folderInput.value = parts.join("/");
          loadFolders();
        });
        foldersBox.appendChild(up);
      }
      if (!entries.length) {
        var none = document.createElement("div");
        none.className = "tmg-folders-none";
        none.textContent = folder ? "No subfolders here." : "No folders in the project yet.";
        foldersBox.appendChild(none);
        return;
      }
      entries.forEach(function (entry) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = entry.name + "/";
        btn.addEventListener("click", function () {
          folderInput.value = entry.path;
          loadFolders();
        });
        foldersBox.appendChild(btn);
      });
    }

    function loadFolders() {
      if (!project) {
        foldersBox.innerHTML = "";
        var note = document.createElement("div");
        note.className = "tmg-folders-none";
        note.textContent = "No project open.";
        foldersBox.appendChild(note);
        return;
      }
      listFolders(project, currentFolder())
        .then(renderFolders)
        .catch(function () {
          foldersBox.innerHTML = "";
          var bad = document.createElement("div");
          bad.className = "tmg-folders-none";
          bad.textContent = "Could not read that folder.";
          foldersBox.appendChild(bad);
        });
    }

    folderInput.addEventListener("change", loadFolders);
    folderInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        loadFolders();
      }
    });

    if (!project) {
      saveBtn.disabled = true;
      setStatus("No project open.", "err");
    } else {
      setStatus("");
    }

    function payload() {
      if (files) {
        return Promise.all(
          files.map(function (f) {
            return blobToBase64(f.blob).then(function (b64) {
              return fetch("/api/files/upload", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  project: project,
                  path: filePath(f.name),
                  data: b64,
                  isBinary: true
                })
              });
            });
          })
        ).then(function (results) {
          results.forEach(function (res, i) {
            if (!res.ok) throw new Error(files[i].name + ": HTTP " + res.status);
          });
          return results[0];
        });
      }
      if (blob) {
        return blobToBase64(blob).then(function (b64) {
          return fetch("/api/files/upload", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              project: project,
              path: targetPath(),
              data: b64,
              isBinary: true
            })
          });
        });
      }
      return fetch("/api/files/write", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project: project, path: targetPath(), content: text || "" })
      });
    }

    saveBtn.addEventListener("click", function () {
      if (!files) {
        var name = nameInput.value.trim();
        if (!name) {
          setStatus("Give the file a name.", "err");
          nameInput.focus();
          return;
        }
        if (name.indexOf("/") !== -1) {
          setStatus("The file name cannot contain / — pick a folder above.", "err");
          return;
        }
      }
      saveBtn.disabled = true;
      setStatus(files ? "Saving " + files.length + (files.length === 1 ? " file..." : " files...") : "Saving...");
      payload()
        .then(function (res) {
          if (!res.ok) throw new Error("HTTP " + res.status);
          return res.json();
        })
        .then(function () {
          var saved = files ? (currentFolder() || project) : targetPath();
          setStatus(
            files
              ? "Saved " + files.length + (files.length === 1 ? " file to " : " files to ") + saved
              : "Saved to " + saved,
            "ok"
          );
          try {
            if (window.parent && window.parent.refreshExplorer) window.parent.refreshExplorer();
          } catch (e) {}
          if (typeof opts.onSaved === "function") opts.onSaved(saved);
          setTimeout(close, 900);
        })
        .catch(function (err) {
          saveBtn.disabled = false;
          setStatus("Save failed: " + (err && err.message ? err.message : err), "err");
        });
    });

    overlay.querySelector(".tmg-cancel").addEventListener("click", close);
    overlay.querySelector(".tmg-save-x").addEventListener("click", close);
    // No backdrop click and no Escape: this dialog closes only through
    // Cancel or the X, so a stray click can't lose a save.

    var projEl = overlay.querySelector(".tmg-save-proj");
    projEl.textContent = project || "No project open.";

    loadFolders();

    // The cache may be older than the studio's current state: re-check the
    // sources and, if the project changed, switch the dialog over to it.
    fetchServerProject()
      .then(function () {
        var next = projectPath();
        if (next === project) return;
        project = next;
        projEl.textContent = project || "No project open.";
        saveBtn.disabled = !project;
        setStatus(project ? "" : "No project open.", project ? "" : "err");
        loadFolders();
      })
      .catch(function () {});

    if (files) {
      folderInput.focus();
      folderInput.select();
    } else {
      nameInput.focus();
      nameInput.select();
    }
  }

  window.TmgSaveDialog = { open: open, projectPath: projectPath };
})();
