// Owner: Time And Time Studio
// Date: 2026-09-22 20:55 +0700

const fs = require('fs');
const path = require('path');
const url = require('url');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const processManager = require('./process');
const perfMonitor = require('./perf-monitor');
const projectManager = require('./project');
const projectCreate = require('./project-create');
const projectOpen = require('./project-open');
const fileSystem = require('./file-system');
const projectSettings = require('./project-settings');
const jsonState = require('./json-state');
const tslCompiler = require('./tsl-compiler');
const tslSymbols = require('./tsl-symbols');
const tmeApi = require('./tme-api');
const { renderMarkdownDocument } = require('./markdown-docs');
const languages = require('./languages');
const tmeBuild = require('./build');
const gameRunner = require('./game-runner');
const gameExport = require('./game-export');
const nativeExport = require('./native/export');
const androidKeys = require('./native/apksign');
const githubPush = require('./github-push');
const assetManager = require('./asset-manager');
const { createAudioCapture } = require('./audio-capture');
const { getPublic, getRoot } = require('./paths');

// File APIs use only a project explicitly opened in this server session.
let activeProjectPath = null;
let projectClosed = false;
const soundAudio = createAudioCapture();
process.once('exit', () => soundAudio.stopSync());
function currentProjectPath() { return projectClosed ? null : activeProjectPath; }

function requireProject(requested) {
  const current = currentProjectPath();
  if (!current) { const error = new Error('Open a project before accessing files.'); error.statusCode = 403; throw error; }
  const root = fs.realpathSync(current);
  if (requested && fs.realpathSync(path.resolve(requested)) !== root) {
    const error = new Error('File access is limited to the open project.'); error.statusCode = 403; throw error;
  }
  return root;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

function openInFileManager(target) {
  const isWindows = process.platform === 'win32';
  const commands = isWindows
    ? [['explorer.exe', [target]]]
    : [['xdg-open', [target]], ['gio', ['open', target]]];
  return new Promise((resolve, reject) => {
    let index = 0;
    const tryNext = () => {
      if (index >= commands.length) return reject(new Error('Could not find a file manager opener (xdg-open/gio)'));
      const [command, args] = commands[index++];
      let settled = false;
      let child;
      try {
        child = spawn(command, args, { detached: !isWindows, stdio: 'ignore', windowsHide: false });
      } catch (error) {
        return tryNext();
      }
      child.once('error', () => {
        if (settled) return;
        settled = true;
        tryNext();
      });
      child.once('spawn', () => {
        if (settled) return;
        settled = true;
        if (!isWindows) child.unref();
        resolve();
      });
    };
    tryNext();
  });
}

const PROJECT_FILE_EXTS = new Set(['.tsl', '.png', '.wav']);
const PROJECT_EDITABLE_EXTS = new Set(['.tsl']);
const TOOL_DATA_PATTERN = /(^|\/)([^/]+\.(pixel|tileset|tilemap)\.json|[^/]+\.tmsong)$/;
const HIDDEN_TOOL_PATTERN = /(^|\/)\.[^/]+$/;

function isToolDataPath(relativePath) {
  const rel = String(relativePath || '').replace(/\\/g, '/');
  return TOOL_DATA_PATTERN.test(rel) || HIDDEN_TOOL_PATTERN.test(rel);
}

function isValidPng(buffer) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return buffer.length >= 8 && buffer.subarray(0, 8).equals(sig);
}

function isValidWav(buffer) {
  return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WAVE';
}

const routes = [];

const gamePreviewMap = new Map();

// Project -> child process of the in-progress game build, so Stop can kill it.
const gameBuildProcesses = new Map();

function getOrCreatePreviewHash(projectPath) {
  for (const [h, p] of gamePreviewMap) {
    if (p === projectPath) return h;
  }
  const hash = crypto.createHash('md5').update(projectPath + Date.now()).digest('hex').slice(0, 8);
  gamePreviewMap.set(hash, projectPath);
  return hash;
}

function removePreviewsForProject(projectPath) {
  for (const [h, p] of gamePreviewMap) {
    if (p === projectPath) gamePreviewMap.delete(h);
  }
}

function serveGamePreview(req, res, pathname) {
  const match = pathname.match(/^\/game\/([a-f0-9]+)(\/.*)?$/);
  if (!match) { res.writeHead(404); res.end('Not Found'); return; }
  const hash = match[1];
  const subPath = (match[2] && match[2].length > 1) ? match[2] : '/index.html';
  const projectPath = gamePreviewMap.get(hash);
  if (!projectPath) { res.writeHead(404); res.end('Game preview not found'); return; }
  const buildOutput = gameRunner.findBuildOutput(projectPath);
  if (!buildOutput) { res.writeHead(404); res.end('No build output. Build the project first.'); return; }
  const buildDir = path.dirname(buildOutput);
  const rel = subPath.startsWith('/') ? subPath.slice(1) : subPath;
  const fullPath = path.resolve(buildDir, rel);
  if (!fullPath.startsWith(buildDir + path.sep) && fullPath !== buildDir) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  if (!fs.existsSync(fullPath)) { res.writeHead(404); res.end('Not Found'); return; }
  try {
    if (fs.statSync(fullPath).isDirectory()) {
      res.writeHead(404); res.end('Not Found'); return;
    }
  } catch (e) { res.writeHead(404); res.end('Not Found'); return; }
  const ext = path.extname(fullPath);
  const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
  const data = fs.readFileSync(fullPath);
  res.writeHead(200, { 'Content-Type': mimeType, 'Cache-Control': 'no-cache' });
  res.end(data);
}

// Serve the TME rendering engine (WebGPU/WebGL) for built-in tools that draw
// through the same engine as TME games instead of Canvas 2D.
const TME_ENGINE_FILES = {
  '/tme/temf.js': 'TME/tme/src/temf/runtime.js',
  '/tme/temf-webgpu.js': 'TME/tme/src/temf/runtime-webgpu.js',
  '/tme/temf-webgl.js': 'TME/tme/src/temf/runtime-webgl.js',
};
const TME_FONT_FILES = new Set(['kanit.js', 'kanit.png', 'OFL.txt']);
function serveTmeEngine(req, res, pathname) {
  if (pathname === '/tme/game.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end('/* TME host module: the tool registers its scene via window.setGame(). */\nexport {};\n');
    return;
  }
  if (pathname.startsWith('/_font/')) return serveTmeEngine(req, res, '/tme' + pathname);
  let fullPath = '';
  if (TME_ENGINE_FILES[pathname]) {
    fullPath = path.join(getRoot(), TME_ENGINE_FILES[pathname]);
  } else if (pathname.startsWith('/tme/_font/')) {
    const name = pathname.slice('/tme/_font/'.length);
    if (!TME_FONT_FILES.has(name)) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    // Prefer the release-baked TME atlas; fall back to Sound Tool's committed
    // copy so dev/test runs work before pack.sh bakes the font.
    const baked = path.join(getRoot(), 'TME/tme/templates/web/_font', name);
    fullPath = fs.existsSync(baked) ? baked : path.join(getRoot(), 'tool/sound/tme/_font', name);
  }
  if (!fullPath || !fs.existsSync(fullPath)) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const ext = path.extname(fullPath);
  const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mimeType, 'Cache-Control': 'no-cache' });
  res.end(fs.readFileSync(fullPath));
}

// Serve the built-in tools from <root>/tool/, sandboxed to that folder.
function serveTool(req, res, pathname) {
  const toolDir = path.join(getRoot(), 'tool');
  let rel = pathname.replace(/^\/tool\/?/, '');
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  const fullPath = path.resolve(toolDir, rel);
  if (fullPath !== toolDir && !fullPath.startsWith(toolDir + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  let target = fullPath;
  try {
    if (fs.statSync(target).isDirectory()) target = path.join(target, 'index.html');
  } catch (e) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  if (!fs.existsSync(target)) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const ext = path.extname(target);
  const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
  try {
    res.writeHead(200, { 'Content-Type': mimeType, 'Cache-Control': 'no-cache' });
    res.end(fs.readFileSync(target));
  } catch (e) {
    res.writeHead(500);
    res.end('Error');
  }
}

function route(method, pathname, handler) {
  routes.push({ method: method.toUpperCase(), pathname, handler });
}

function matchRoute(method, pathname) {
  for (const r of routes) {
    if (r.method !== method.toUpperCase()) continue;
    if (r.pathname === pathname) {
      return { route: r, params: {} };
    }
    // Handle parameterized routes like /api/process/:id
    if (r.pathname.includes(':')) {
      const routeParts = r.pathname.split('/');
      const pathParts = pathname.split('/');
      if (routeParts.length === pathParts.length) {
        const params = {};
        let match = true;
        for (let i = 0; i < routeParts.length; i++) {
          if (routeParts[i].startsWith(':')) {
            params[routeParts[i].substring(1)] = pathParts[i];
          } else if (routeParts[i] !== pathParts[i]) {
            match = false;
            break;
          }
        }
        if (match) {
          return { route: r, params };
        }
      }
    }

  }
  return null;
}

function handleRequest(req, res) {
  const parsed = url.parse(req.url);
  const pathname = parsed.pathname;
  const method = req.method;

  if (pathname === '/api/health') {
    return sendJson(res, 200, { status: 'ok' });
  }

  const markdownDocs = {
    '/docs/sound.json': { file: 'docs/SOUND_TOOL.md', title: 'Docs — Sound Tool' },
  };
  if (markdownDocs[pathname]) {
    const entry = markdownDocs[pathname];
    try {
      const query = url.parse(req.url, true).query;
      const lang = typeof query.lang === 'string' ? query.lang.toLowerCase().replace(/[^a-z0-9_-]/g, '') : '';
      let file = entry.file;
      if (lang && lang !== 'en') {
        const dot = file.lastIndexOf('.');
        const localized = dot > 0 ? file.slice(0, dot) + '.' + lang + file.slice(dot) : file + '.' + lang;
        if (fs.existsSync(path.join(getRoot(), localized))) file = localized;
      }
      const markdown = fs.readFileSync(path.join(getRoot(), file), 'utf8');
      const data = renderMarkdownDocument(markdown, entry.title);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify(data));
    } catch (e) {
      sendError(res, 404, 'Docs file not found: ' + entry.file);
    }
    return;
  }

  if (pathname.startsWith('/game/')) {
    return serveGamePreview(req, res, pathname);
  }

  // Shared TME renderer assets for tools that draw through the game engine.
  if (pathname === '/tme' || pathname.startsWith('/tme/') || pathname.startsWith('/_font/')) {
    return serveTmeEngine(req, res, pathname);
  }

  // Built-in tools (pixel editor, tile map) live in the repo's tool/ dir
  if (pathname === '/tool' || pathname.startsWith('/tool/')) {
    return serveTool(req, res, pathname);
  }

  const matched = matchRoute(method, pathname);

  if (matched) {
    const { route: routeHandler, params } = matched;
    // Add params to req for parameterized routes
    req.params = params;
    routeHandler.handler(req, res, parsed);
    return;
  }

  serveStatic(req, res, pathname);
}

function serveStatic(req, res, pathname) {
  let filePath = path.join(getPublic(), pathname);

  if (pathname === '/' || pathname === '/index.html') {
    filePath = path.join(getPublic(), 'index.html');
  }

  const normalized = path.normalize(filePath);
  const publicDir = path.normalize(getPublic());

  if (normalized !== publicDir && !normalized.startsWith(publicDir + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(normalized)) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  try {
    if (fs.statSync(normalized).isDirectory()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
  } catch (e) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  const ext = path.extname(normalized);
  const mimeType = MIME_TYPES[ext] || 'application/octet-stream';

  try {
    const data = fs.readFileSync(normalized);
    res.writeHead(200, { 'Content-Type': mimeType, 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch (e) {
    res.writeHead(500);
    res.end('Internal Server Error');
  }
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk.toString(); });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

// App preferences use a fixed private JSON file, not file APIs.
function allowStateRequest(req,res) {
  res.setHeader('Cache-Control','no-store');
  const address=req.socket?.remoteAddress;
  let hostname='';
  try { hostname=new URL('http://' + req.headers.host).hostname; } catch {}
  if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address) || !['localhost','127.0.0.1','[::1]'].includes(hostname) || (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) || req.headers['sec-fetch-site'] === 'cross-site') {
    sendError(res,403,'App state is available only to the local app.'); return false;
  }
  return true;
}
route('GET','/api/state',(req,res)=>{
  if(!allowStateRequest(req,res))return;
  try { sendJson(res,200,jsonState.read()); } catch(error) { sendError(res,500,error.message); }
});
route('POST','/api/state',async(req,res)=>{
  if(!allowStateRequest(req,res))return;
  try { const body=await readBody(req);sendJson(res,200,jsonState.update(body.changes,body.onlyMissing??false)); }
  catch(error) { sendError(res,400,error.message); }
});

// API Routes
route('GET', '/api/languages', (req, res) => {
  try {
    const list = languages.listLanguages();
    const fallback = list.some(lang => lang.code === 'en') ? 'en' : (list[0]?.code || 'en');
    sendJson(res, 200, { default: fallback, languages: list });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('GET', '/api/language/:code', (req, res) => {
  try {
    const data = languages.getLanguage(req.params.code);
    if (!data) return sendError(res, 404, 'Language not found');
    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, 200, data);
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('GET', '/api/version', (req, res) => {
  try {
    const root = path.join(__dirname, '..');
    let version = '';
    try {
      for (const raw of fs.readFileSync(path.join(root, 'build-settings.conf'), 'utf8').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#') || !line.includes('=')) continue;
        const index = line.indexOf('=');
        if (line.slice(0, index).trim() !== 'APP_VERSION') continue;
        version = line.slice(index + 1).split('#')[0].trim();
        if (version) break;
      }
    } catch {}
    if (!version) version = fs.readFileSync(path.join(root, 'APP_VERSION'), 'utf8').trim();
    sendJson(res, 200, { version: version || '0.0.0' });
  } catch (e) {
    sendJson(res, 200, { version: '0.0.0' });
  }
});

route('GET', '/api/projects', (req, res) => {
  sendJson(res, 200, { projects: projectManager.listProjects() });
});

route('POST', '/api/project/new', async (req, res) => {
  try {
    const { name, path: projectPath } = await readBody(req);
    if (!name) {
      return sendError(res, 400, 'Project name is required');
    }
    const fullPath = projectPath ? path.join(projectPath, name) : path.join(process.cwd(), name);
    projectManager.saveProject(fullPath);
    activeProjectPath = fullPath; projectClosed = false;
    sendJson(res, 200, { name, path: fullPath, created: true });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/project/create', (req, res) => {
  readBody(req).then(async body => {
    const { name, path: baseDir } = body;
    if (!name || !baseDir) {
      return sendError(res, 400, 'Name and path are required');
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });

    const projectPath = path.join(baseDir, name);

    const cleanup = projectCreate.onProgress(projectPath, (message, type) => {
      res.write('data: ' + JSON.stringify({ message, type }) + '\n\n');
    });

    projectCreate.createProject(name, baseDir)
      .then(result => {
        projectManager.saveProject(result.path);
        activeProjectPath = fs.realpathSync(result.path); projectClosed = false;
        res.write('data: ' + JSON.stringify({ type: 'complete', project: result }) + '\n\n');
        res.end();
        cleanup();
      })
      .catch(err => {
        res.write('data: ' + JSON.stringify({ type: 'error', error: err.message }) + '\n\n');
        res.end();
        cleanup();
      });
  }).catch(err => {
    sendError(res, 400, err.message);
  });
});

route('POST', '/api/project/open', async (req, res) => {
  try {
    const { path: projectPath } = await readBody(req);
    if (!projectPath) {
      return sendError(res, 400, 'Project path is required');
    }
    // A folder that vanished (deleted/moved) and a folder that simply is
    // not a project are normal answers for a stale saved path, not server
    // faults: 200 + error keeps the browser console clean (same rule as
    // the ENOENT reads below) — the client only looks at data.error.
    if (!fs.existsSync(projectPath)) {
      return sendJson(res, 200, { error: 'Project not found: ' + projectPath });
    }
    const project = projectOpen.loadProject(projectPath);
    if (!project) {
      return sendJson(res, 200, { error: 'Not a valid project (.tmeconfig or legacy TME folder not found)' });
    }
    projectManager.saveProject(project.path);
    activeProjectPath = fs.realpathSync(project.path);
    projectClosed = false;
    sendJson(res, 200, { ...project, opened: true });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('GET', '/api/project/build-config', (req, res) => {
  try {
    const root = requireProject(url.parse(req.url, true).query.project);
    sendJson(res, 200, { project: root, ...projectSettings.read(root) });
  } catch (error) { sendError(res, error.statusCode || 400, error.message); }
});
route('POST', '/api/project/build-config', async (req, res) => {
  try {
    const body = await readBody(req), root = requireProject(body.project);
    if (!Array.isArray(body.exclude)) return sendError(res, 400, 'Excluded folders must be an array.');
    sendJson(res, 200, { config: projectSettings.save(root, body.exclude, body.native) });
  } catch (error) { sendError(res, error.statusCode || 400, error.message); }
});

function resolveAndroidAppId(root, requested) {
  const value = typeof requested === 'string' ? requested.trim() : '';
  if (value) {
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(value)) {
      const error = new Error('native.appId must be a valid reverse-domain package name (for example com.example.mygame)');
      error.statusCode = 400;
      throw error;
    }
    return value;
  }
  return nativeExport.loadNativeConfig(root).appId;
}

route('GET', '/api/native/android-key', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const query = url.parse(req.url, true).query;
    const root = requireProject(query.project);
    const appId = resolveAndroidAppId(root, query.appId);
    sendJson(res, 200, androidKeys.signingKeyInfo(appId));
  } catch (error) {
    sendError(res, error.statusCode || 400, error.message);
  }
});

route('POST', '/api/native/android-key', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = await readBody(req);
    const root = requireProject(body.project);
    const appId = resolveAndroidAppId(root, body.appId);
    sendJson(res, 200, androidKeys.createSigningKey(appId, { details: body.details }));
  } catch (error) {
    sendError(res, error.statusCode || 400, error.message);
  }
});

route('DELETE', '/api/native/android-key', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = await readBody(req);
    const root = requireProject(body.project);
    const appId = resolveAndroidAppId(root, body.appId);
    sendJson(res, 200, androidKeys.deleteSigningKey(appId));
  } catch (error) {
    sendError(res, error.statusCode || 400, error.message);
  }
});

route('GET', '/api/github/info', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const query = url.parse(req.url, true).query;
    const root = requireProject(query.project);
    sendJson(res, 200, await githubPush.info(root));
  } catch (error) {
    sendError(res, error.statusCode || 400, error.message);
  }
});

route('POST', '/api/github/push', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = await readBody(req);
    const root = requireProject(body.project);
    const result = await githubPush.push(root, { url: body.url, key: body.key, message: body.message });
    sendJson(res, 200, result);
  } catch (error) {
    sendError(res, error.statusCode || 400, error.message);
  }
});

route('POST', '/api/github/revert', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = await readBody(req);
    const root = requireProject(body.project);
    const result = await githubPush.revert(root);
    sendJson(res, 200, result);
  } catch (error) {
    sendError(res, error.statusCode || 400, error.message);
  }
});

route('GET', '/api/project/current', (req, res) => {
  sendJson(res, 200, { path: currentProjectPath() });
});

route('POST', '/api/project/close', (req, res) => {
  activeProjectPath = null;
  projectClosed = true;
  sendJson(res, 200, { closed: true });
});

route('POST', '/api/path-exists', async (req, res) => {
  try {
    const { paths } = await readBody(req);
    if (!Array.isArray(paths)) {
      return sendError(res, 400, 'paths must be an array');
    }
    const results = paths.map(p => ({ path: p, exists: fs.existsSync(p) && fs.statSync(p).isDirectory() }));
    sendJson(res, 200, results);
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/browse', async (req, res) => {
  try {
    const { path: browsePath } = await readBody(req);
    const targetPath = browsePath || os.homedir();
    let resolved;
    try {
      resolved = path.resolve(targetPath);
    } catch (e) {
      return sendError(res, 400, 'Invalid path');
    }
    if (!fs.existsSync(resolved)) {
      return sendError(res, 404, 'Path not found');
    }
    if (!fs.statSync(resolved).isDirectory()) {
      return sendError(res, 400, 'Not a directory');
    }
    const items = fs.readdirSync(resolved, { withFileTypes: true });
    const folders = [];
    for (const item of items) {
      if (item.name.startsWith('.')) continue;
      if (item.isDirectory()) {
        folders.push({ name: item.name, path: path.join(resolved, item.name) });
      }
    }
    folders.sort((a, b) => a.name.localeCompare(b.name));
    const parent = path.dirname(resolved);
    sendJson(res, 200, { path: resolved, parent: parent !== resolved ? parent : null, folders });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/files', async (req, res) => {
  try {
    const { path: filename } = await readBody(req), root = requireProject();
    if (!filename) return sendError(res, 400, 'Path is required');
    const relative = path.relative(root, path.resolve(filename));
    const entries = fileSystem.listDirectory(root, relative);
    sendJson(res, 200, { path: fileSystem.resolveSafe(root, relative), items: entries.map(entry => ({ name: entry.name, type: entry.type === 'folder' ? 'directory' : 'file' })) });
  } catch (error) { sendError(res, error.statusCode || 400, error.message); }
});
route('POST', '/api/file/read', async (req, res) => {
  try {
    const { path: filename } = await readBody(req), root = requireProject();
    if (!filename) return sendError(res, 400, 'Path is required');
    const content = fileSystem.readFile(root, path.relative(root, path.resolve(filename)));
    sendJson(res, 200, { path: filename, content });
  } catch (error) { sendError(res, error.statusCode || 400, error.message); }
});
route('POST', '/api/file/save', async (req, res) => {
  try {
    const { path: filename, content } = await readBody(req), root = requireProject();
    if (!filename || content === undefined) return sendError(res, 400, 'Path and content are required');
    fileSystem.writeFile(root, path.relative(root, path.resolve(filename)), content);
    sendJson(res, 200, { path: filename, saved: true });
  } catch (error) { sendError(res, error.statusCode || 400, error.message); }
});

route('POST', '/api/process/run', async (req, res) => {
  try {
    const { action } = await readBody(req);
    processManager.spawnProcess('run', 'echo', ['Game running...']);
    sendJson(res, 200, { id: 'run', started: true });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/process/stop', async (req, res) => {
  try {
    const { action } = await readBody(req);
    processManager.killProcess('run');
    sendJson(res, 200, { id: 'run', stopped: true });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/process/build', async (req, res) => {
  try {
    processManager.spawnProcess('build', 'echo', ['Build complete.']);
    sendJson(res, 200, { id: 'build', started: true });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/diagnostics', async (req, res) => {
  try {
    const { content } = await readBody(req);
    const diagnostics = [];
    if (content) {
      const lines = content.split('\n');
      lines.forEach((line, index) => {
        if (line.trim() && line.match(/[^a-zA-Z_][a-zA-Z_]+$/)) {
          const match = line.match(/[^a-zA-Z_][a-zA-Z_]+$/);
          if (match && match[0].trim().length > 0) {
            diagnostics.push({
              severity: 'warning',
              message: 'Unexpected token: ' + match[0].trim(),
              line: index + 1,
              character: match.index
            });
          }
        }
      });
    }
    sendJson(res, 200, { diagnostics });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('GET', '/api/files/list', (req, res) => {
  try {
    const parsed = url.parse(req.url, true);
    const projectPath = requireProject(parsed.query.project);
    const relativePath = parsed.query.path || '';

    if (!projectPath) {
      return sendError(res, 400, 'Project path is required');
    }

    // hidden=1 also lists dot-folders (pixel reads its .tmg-studio saves).
    const entries = fileSystem.listDirectory(projectPath, relativePath, parsed.query.hidden === '1');
    sendJson(res, 200, { entries });
  } catch (e) {
    sendError(res, e.statusCode || 400, e.message);
  }
});

route('POST', '/api/reveal', async (req, res) => {
  try {
    const body = await readBody(req);
    const projectPath = requireProject(body.project);
    if (!body.path || typeof body.path !== 'string') return sendError(res, 400, 'Folder path is required');
    const target = fileSystem.resolveSafe(projectPath, body.path);
    if (!fs.existsSync(target)) return sendError(res, 404, 'Export folder not found');
    let realTarget = fs.realpathSync(target);
    if (fs.statSync(realTarget).isFile()) realTarget = path.dirname(realTarget);
    const realProject = fs.realpathSync(projectPath);
    if (realTarget !== realProject && !realTarget.startsWith(realProject + path.sep)) {
      return sendError(res, 403, 'Only folders inside the open project can be opened.');
    }
    await openInFileManager(realTarget);
    sendJson(res, 200, { ok: true, path: realTarget });
  } catch (e) {
    sendError(res, e.statusCode || 500, e.message);
  }
});

route('GET', '/api/files/read', (req, res) => {
  try {
    const parsed = url.parse(req.url, true);
    const projectPath = requireProject(parsed.query.project);
    const relativePath = parsed.query.path;

    if (!projectPath || !relativePath) {
      return sendError(res, 400, 'Project path and file path are required');
    }

    try {
      const content = fileSystem.readFile(projectPath, relativePath);
      sendJson(res, 200, { content });
    } catch (e) {
      // A file that simply isn't there is a normal answer for optional
      // reads (.pixel-session.json snapshots, stale restored tabs):
      // respond 200 + content:null so the browser console stays clean.
      // Path errors and everything else still fall through as 400.
      if (e && e.code === 'ENOENT') return sendJson(res, 200, { content: null });
      throw e;
    }
  } catch (e) {
    sendError(res, e.statusCode || 400, e.message);
  }
});

route('GET', '/api/files/raw', (req, res) => {
  try {
    const parsed = url.parse(req.url, true);
    const projectPath = requireProject(parsed.query.project);
    const relativePath = parsed.query.path;

    if (!projectPath || !relativePath) {
      return sendError(res, 400, 'Project path and file path are required');
    }

    const fullPath = fileSystem.resolveSafe(projectPath, relativePath);
    const ext = path.extname(fullPath).toLowerCase();
    const data = fs.readFileSync(fullPath);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  } catch (e) {
    sendError(res, e.statusCode || 400, e.message);
  }
});

route('POST', '/api/files/read', async (req, res) => {
  try {
    const { project, path: relativePath } = await readBody(req);
    if (!relativePath) {
      return sendError(res, 400, 'File path is required');
    }
    const projectPath = requireProject(project);
    const content = fileSystem.readFile(projectPath, relativePath);
    sendJson(res, 200, { content });
  } catch (e) {
    sendError(res, e.statusCode || 400, e.message);
  }
});

route('POST', '/api/files/write', async (req, res) => {
  try {
    const { project, path: relativePath, content } = await readBody(req);
    const projectPath = requireProject(project);
    if (!project || !relativePath) {
      return sendError(res, 400, 'Project path and file path are required');
    }

    fileSystem.resolveSafe(projectPath, relativePath);
    const ext = path.extname(relativePath).toLowerCase();
    if (!PROJECT_EDITABLE_EXTS.has(ext) && !isToolDataPath(relativePath)) {
      return sendError(res, 400, 'Only .tsl files can be edited; tool project data is allowed separately');
    }
    fileSystem.writeFile(projectPath, relativePath, content);
    sendJson(res, 200, { success: true });
  } catch (e) {
    sendError(res, e.statusCode || 400, e.message);
  }
});

route('POST', '/api/files/create', async (req, res) => {
  try {
    const { project, path: relativePath } = await readBody(req);
    const projectPath = requireProject(project);
    if (!project || !relativePath) {
      return sendError(res, 400, 'Project path and file path are required');
    }

    fileSystem.resolveSafe(projectPath, relativePath);
    if (path.extname(relativePath).toLowerCase() !== '.tsl') {
      return sendError(res, 400, 'Only .tsl files can be created');
    }
    fileSystem.createFile(projectPath, relativePath);
    sendJson(res, 200, { success: true });
  } catch (e) {
    sendError(res, e.statusCode || 400, e.message);
  }
});

route('POST', '/api/files/folder', async (req, res) => {
  try {
    const { project, path: relativePath } = await readBody(req);
    const projectPath = requireProject(project);
    if (!project || !relativePath) {
      return sendError(res, 400, 'Project path and folder path are required');
    }

    fileSystem.createFolder(projectPath, relativePath);
    sendJson(res, 200, { success: true });
  } catch (e) {
    sendError(res, e.statusCode || 400, e.message);
  }
});

route('POST', '/api/files/upload', async (req, res) => {
  try {
    const { project, path: relativePath, data, isBinary } = await readBody(req);
    const projectPath = requireProject(project);
    if (!project || !relativePath || data === undefined) {
      return sendError(res, 400, 'Project, path, and data are required');
    }

    fileSystem.resolveSafe(projectPath, relativePath);
    const ext = path.extname(relativePath).toLowerCase();
    if (!['.png', '.wav'].includes(ext)) {
      return sendError(res, 400, 'Only .png and .wav files can be imported');
    }
    if (!isBinary) {
      return sendError(res, 400, 'Image and WAV imports must be binary');
    }
    const buffer = Buffer.from(data, 'base64');
    if (ext === '.png' && !isValidPng(buffer)) {
      return sendError(res, 400, 'Invalid PNG file header');
    }
    if (ext === '.wav' && !isValidWav(buffer)) {
      return sendError(res, 400, 'Invalid WAV file header');
    }
    // Same sandbox as every other write: resolveSafe keeps the upload
    // inside the project folder instead of trusting the relative path.
    fileSystem.writeFileBinary(projectPath, relativePath, buffer);

    sendJson(res, 200, { success: true });
  } catch (e) {
    sendError(res, e.statusCode || 500, e.message);
  }
});

route('POST', '/api/files/rename', async (req, res) => {
  try {
    const { project, path: oldPath, name } = await readBody(req);
    const projectPath = requireProject(project);
    if (!project || !oldPath || !name) {
      return sendError(res, 400, 'Project path, old path, and new name are required');
    }

    const resolvedOld = fileSystem.resolveSafe(projectPath, oldPath);
    fileSystem.resolveSafe(projectPath, path.join(path.dirname(oldPath), name));
    if (!fs.statSync(resolvedOld).isDirectory()) {
      const oldExt = path.extname(oldPath).toLowerCase();
      const newExt = path.extname(name).toLowerCase();
      if (oldExt !== newExt || !PROJECT_FILE_EXTS.has(newExt)) {
        return sendError(res, 400, 'Cannot change a file to another type; rename without changing its extension');
      }
    }
    fileSystem.rename(projectPath, oldPath, name);
    sendJson(res, 200, { success: true });
  } catch (e) {
    sendError(res, e.statusCode || 400, e.message);
  }
});

route('POST', '/api/files/delete', async (req, res) => {
  try {
    const { project, path: relativePath } = await readBody(req);
    const projectPath = requireProject(project);
    if (!project || !relativePath) {
      return sendError(res, 400, 'Project path and file path are required');
    }

    fileSystem.deleteItem(projectPath, relativePath);
    sendJson(res, 200, { success: true });
  } catch (e) {
    sendError(res, e.statusCode || 400, e.message);
  }
});

route('POST', '/api/tsl/diagnose', async (req, res) => {
  try {
    const { project, source, filename } = await readBody(req);
    if (!project || !source) {
      return sendError(res, 400, 'Project and source are required');
    }

    const filenameToUse = filename || 'source.tsl';
    const diagnostics = tslCompiler.getDiagnostics(project, source, filenameToUse);
    sendJson(res, 200, { diagnostics });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/tsl/symbols', async (req, res) => {
  try {
    const { project, source, filename } = await readBody(req);
    if (!project) {
      return sendError(res, 400, 'Project path is required');
    }

    const filenameToUse = filename || 'source.tsl';
    const { symbols, scopes, error } = tslSymbols.buildSymbols(project, source || '', filenameToUse);
    sendJson(res, 200, { symbols, scopes, error });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/tsl/check', async (req, res) => {
  try {
    const { project, source, filename } = await readBody(req);
    if (!project || source === undefined) {
      return sendError(res, 400, 'Project and source are required');
    }
    const diagnostics = tslCompiler.getDiagnostics(project, source, filename || 'check.tsl');
    sendJson(res, 200, { diagnostics });
  } catch (e) {
    sendJson(res, 200, { diagnostics: [{ type: 'error', message: e.message, line: 1, column: 0 }] });
  }
});

route('POST', '/api/tsl/check-all', async (req, res) => {
  try {
    const { project } = await readBody(req);
    if (!project) return sendError(res, 400, 'Project path is required');
    const allDiagnostics = [];
    function walk(dir) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
          walk(full);
        } else if (entry.isFile() && entry.name.endsWith('.tsl')) {
          const source = fs.readFileSync(full, 'utf-8');
          const rel = path.relative(project, full);
          const diags = tslCompiler.getDiagnostics(project, source, rel);
          for (const d of diags) d.filename = rel;
          allDiagnostics.push(...diags);
        }
      }
    }
    walk(project);
    sendJson(res, 200, { diagnostics: allDiagnostics });
  } catch (e) {
    sendJson(res, 200, { diagnostics: [{ type: 'error', message: e.message, line: 1, column: 0, filename: '' }] });
  }
});

route('POST', '/api/tme-api/completion', async (req, res) => {
  try {
    const body = await readBody(req);
    const project = body.project;
    const completionItems = tmeApi.getApiCompletionItems(project || '', body.lang || requestLanguage(req));
    sendJson(res, 200, { items: completionItems });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});



route('POST', '/api/tme-api/signature', async (req, res) => {
  try {
    const body = await readBody(req);
    const functionName = body.functionName;
    if (!functionName) {
      return sendError(res, 400, 'Function name is required');
    }

    const signature = tmeApi.getApiSignature(body.project || '', functionName, requestLanguage(req));
    if (!signature) {
      return sendError(res, 404, 'Function not found in API');
    }

    sendJson(res, 200, signature);
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/tme-api/hover', async (req, res) => {
  try {
    const body = await readBody(req);
    const symbolName = body.symbolName;
    if (!symbolName) {
      return sendError(res, 400, 'Symbol name is required');
    }

    const hover = tmeApi.getApiHover(body.project || '', symbolName);
    if (!hover) {
      return sendError(res, 404, 'Symbol not found in API');
    }

    sendJson(res, 200, hover);
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

function requestLanguage(req) {
  try {
    const query = url.parse(req.url, true).query;
    return typeof query.lang === 'string' ? query.lang : '';
  } catch { return ''; }
}
route('GET', '/api/tme-api/items', (req, res) => {
  try {
    const items = tmeApi.getTmeApiItems(requestLanguage(req));
    sendJson(res, 200, { items });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('GET', '/api/tsl-api/items', (req, res) => {
  try {
    const items = tmeApi.getTslApiItems(requestLanguage(req));
    sendJson(res, 200, { items });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/build', async (req, res) => {
  try {
    const { project } = await readBody(req);
    if (!project) {
      return sendError(res, 400, 'Project path is required');
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });

    const send = (data, type) => {
      res.write('data: ' + JSON.stringify({ type, data }) + '\n\n');
    };

    processManager.registerExternal('build', 'tme build');

    const buildProcess = tmeBuild.runBuild(
      project,
      (data) => send(data, 'stdout'),
      (data) => send(data, 'stderr'),
      (err, result) => {
        processManager.markExternalDone('build', !err, result ? result.code : null);
        if (err) {
          send(err.message, 'error');
          send(JSON.stringify({ success: false, code: result ? result.code : null }), 'end');
        } else {
          send('Build completed successfully', 'info');
          send(JSON.stringify({ success: true }), 'end');
        }
        res.end();
      }
    );
    processManager.setExternalPid('build', buildProcess || null);
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/export', async (req, res) => {
  try {
    const body = await readBody(req);
    const project = requireProject(body.project);
    const platform = String(body.platform || '').toLowerCase();
    if (platform !== 'linux' && platform !== 'windows' && platform !== 'web') {
      return sendError(res, 400, 'Unsupported export platform: ' + platform);
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });
    const send = (data, type) => {
      res.write('data: ' + JSON.stringify({ type, data }) + '\n\n');
    };

    processManager.registerExternal('export', 'tme export ' + platform);
    send('Building project before export...', 'info');
    const buildProcess = tmeBuild.runBuild(
      project,
      (data) => send(data, 'stdout'),
      (data) => send(data, 'stderr'),
      (err, result) => {
        if (err) {
          processManager.markExternalDone('export', false, result ? result.code : null);
          send(err.message || 'Build failed', 'error');
          send(JSON.stringify({ success: false, code: result ? result.code : null }), 'end');
          res.end();
          return;
        }
        try {
          const exported = gameExport.exportGame(project, platform, {
            root: getRoot(),
            onLog: (message) => send(message, 'info')
          });
          processManager.markExternalDone('export', true, 0);
          send(JSON.stringify({ success: true, ...exported }), 'end');
        } catch (exportError) {
          processManager.markExternalDone('export', false, null);
          send(exportError.message || 'Export failed', 'error');
          send(JSON.stringify({ success: false }), 'end');
        }
        res.end();
      }
    );
    processManager.setExternalPid('export', buildProcess || null);
  } catch (e) {
    sendError(res, e.statusCode || 500, e.message);
  }
});

route('POST', '/api/export-native', async (req, res) => {
  try {
    const body = await readBody(req);
    const project = requireProject(body.project);
    const platform = String(body.platform || '').toLowerCase();
    if (platform !== 'linux' && platform !== 'windows' && platform !== 'android') {
      return sendError(res, 400, 'Unsupported native export platform: ' + platform);
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });
    const send = (data, type) => {
      res.write('data: ' + JSON.stringify({ type, data }) + '\n\n');
    };
    processManager.registerExternal('export-native', 'tmr export ' + platform);
    send('Exporting native ' + platform + ' game...', 'info');
    try {
      const exported = nativeExport.exportNative(project, platform, {
        root: getRoot(),
        onLog: (message) => send(message, 'info')
      });
      processManager.markExternalDone('export-native', true, 0);
      send(JSON.stringify({ success: true, ...exported }), 'end');
    } catch (exportError) {
      processManager.markExternalDone('export-native', false, null);
      send(exportError.message || 'Native export failed', 'error');
      send(JSON.stringify({ success: false }), 'end');
    }
    res.end();
  } catch (e) {
    if (!res.headersSent) sendError(res, e.statusCode || 500, e.message);
    else res.end();
  }
});

route('POST', '/api/game/start', async (req, res) => {
  try {
    const { project } = await readBody(req);
    if (!project) {
      return sendError(res, 400, 'Project path is required');
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });

    const send = (data, type) => {
      res.write('data: ' + JSON.stringify({ type, data }) + '\n\n');
    };

    processManager.registerExternal('game', 'tme build+serve');

    // Kill any previous in-progress build for this project before starting a new one.
    const prevBuild = gameBuildProcesses.get(project);
    if (prevBuild) {
      try { prevBuild.kill(); } catch (e) { /* already dead */ }
      gameBuildProcesses.delete(project);
    }

    send('Building project...', 'info');
    const buildProcess = tmeBuild.runBuild(
      project,
      (data) => send(data, 'stdout'),
      (data) => send(data, 'stderr'),
      (err, result) => {
        gameBuildProcesses.delete(project);
        if (err) {
          processManager.markExternalDone('game', false, result ? result.code : null);
          send(err.message || 'Build failed', 'error');
          send(JSON.stringify({ success: false, code: result ? result.code : null }), 'end');
          res.end();
          return;
        }
        const hash = getOrCreatePreviewHash(project);
        const previewUrl = '/game/' + hash + '/';
        send('Game served at ' + previewUrl, 'info');
        processManager.markExternalDone('game', true, 0);
        send(JSON.stringify({ success: true, url: previewUrl }), 'end');
        res.end();
      }
    );
    if (buildProcess) gameBuildProcesses.set(project, buildProcess);
    processManager.setExternalPid('game', buildProcess || null);
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/game/stop', async (req, res) => {
  try {
    const { project } = await readBody(req);
    if (!project) {
      return sendError(res, 400, 'Project path is required');
    }

    let stopped = false;

    // Kill an in-progress build for this project.
    const buildProc = gameBuildProcesses.get(project);
    if (buildProc) {
      try { buildProc.kill(); stopped = true; } catch (e) { /* already dead */ }
      gameBuildProcesses.delete(project);
    }

    // Stop serving the game preview for this project.
    removePreviewsForProject(project);
    stopped = true;

    if (stopped) {
      processManager.markExternalCancelled('game');
    }
    sendJson(res, 200, { success: true, stopped });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('GET', '/api/game/status', async (req, res) => {
  try {
    const urlObj = new URL(req.url, 'http://localhost');
    const project = urlObj.searchParams.get('project');
    if (!project) {
      return sendError(res, 400, 'Project path is required');
    }

    const status = gameRunner.getGameStatus(project);
    sendJson(res, 200, { status });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('GET', '/api/assets', async (req, res) => {
  try {
    const urlObj = new URL(req.url, 'http://localhost');
    const project = urlObj.searchParams.get('project');
    const partial = urlObj.searchParams.get('partial');

    if (!project) {
      return sendError(res, 400, 'Project path is required');
    }

    let assets;
    if (partial) {
      assets = assetManager.suggestAssets(project, partial);
    } else {
      assets = assetManager.findAssets(project);
    }

    sendJson(res, 200, { assets });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('GET', '/api/perf/snapshot', async (req, res) => {
  sendJson(res, 200, perfMonitor.getSnapshot());
});

route('GET', '/api/perf/stream', async (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  });
  const push = () => {
    try {
      res.write(`data: ${JSON.stringify(perfMonitor.getSnapshot())}\n\n`);
    } catch { /* client closed */ }
  };
  push();
  const timer = setInterval(push, 500);
  req.on('close', () => {
    clearInterval(timer);
    if (!res.writableEnded) res.end();
  });
});

route('GET', '/api/processes', async (req, res) => {
  try {
    const processes = processManager.listProcesses();
    sendJson(res, 200, { processes });
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('GET', '/api/process/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const process = processManager.getProcess(id);
    if (!process) {
      return sendError(res, 404, 'Process not found');
    }
    sendJson(res, 200, process);
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/process/:id/kill', async (req, res) => {
  try {
    const id = req.params.id;
    const result = processManager.killProcess(id);
    if (!result.success) {
      return sendError(res, 400, result.error);
    }
    sendJson(res, 200, result);
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

// Sound Tool microphone capture runs in Node over PipeWire/PulseAudio
// (pactl/parec), matching TMS, because the TMA content shell denies getUserMedia.
route('GET', '/api/sound/audio/sources', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    sendJson(res, 200, await soundAudio.listMicrophones());
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('POST', '/api/sound/audio/record/start', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = await readBody(req);
    if (body.device !== undefined && typeof body.device !== 'string') {
      return sendError(res, 400, 'Invalid microphone selection');
    }
    sendJson(res, 200, await soundAudio.start(body.device || ''));
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

route('GET', '/api/sound/audio/record/poll', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  sendJson(res, 200, soundAudio.poll());
});

route('POST', '/api/sound/audio/record/stop', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    sendJson(res, 200, await soundAudio.stop());
  } catch (e) {
    sendError(res, 500, e.message);
  }
});

module.exports = { handleRequest, sendJson, sendError, route };
