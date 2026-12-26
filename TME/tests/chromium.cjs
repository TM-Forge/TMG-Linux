'use strict';

// Minimal test-only CDP transport using Node's built-in WebSocket/fetch.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function launchChromium(executable) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tme-chromium-'));
  const process = spawn(executable, ['--headless', '--no-sandbox', '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1', '--user-data-dir=' + profile,
    '--enable-unsafe-swiftshader', '--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '', launchError;
  process.stderr.on('data', data => { stderr = (stderr + data).slice(-4000); });
  process.on('error', error => { launchError = error; });
  let client;
  async function close() {
    if (client && process.exitCode === null && !process.signalCode) {
      await Promise.race([client.send('Browser.close').catch(() => {}), delay(1000)]);
    }
    client?.close();
    if (process.exitCode === null && !process.signalCode && !launchError) {
      const exited = new Promise(resolve => process.once('exit', resolve));
      process.kill('SIGTERM');
      const timer = setTimeout(() => process.kill('SIGKILL'), 2000);
      await exited; clearTimeout(timer);
    }
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  }
  try {
    const portFile = path.join(profile, 'DevToolsActivePort'), deadline = Date.now() + 15000;
    while (!fs.existsSync(portFile)) {
      if (launchError) throw launchError;
      if (process.exitCode !== null || Date.now() > deadline) throw new Error('Chromium failed to start: ' + stderr);
      await delay(50);
    }
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const socket = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    let nextId = 0; const pending = new Map(), listeners = new Set();
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const request = pending.get(message.id); if (!request) return;
        pending.delete(message.id); clearTimeout(request.timer);
        if (message.error) request.reject(new Error(JSON.stringify(message.error))); else request.resolve(message.result);
      } else for (const listener of listeners) listener(message);
    });
    socket.addEventListener('close', () => {
      for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('Chromium connection closed')); }
      pending.clear();
    });
    client = { close: () => socket.close(), send(method, params = {}, sessionId) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 15000);
        pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params, sessionId }));
      });
    } };
    return { close, async page() {
      const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true });
      const send = (method, params) => client.send(method, params, sessionId);
      const errors = [];
      const listener = message => {
        if (message.sessionId !== sessionId) return;
        if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
        if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') errors.push(message.params.args.map(arg => arg.description || arg.value).join(' '));
      };
      listeners.add(listener);
      await send('Runtime.enable'); await send('Page.enable');
      await send('Emulation.setDeviceMetricsOverride', { width: 400, height: 260, deviceScaleFactor: 1, mobile: false });
      await send('Emulation.setTouchEmulationEnabled', { enabled: true });
      async function evaluate(expression) {
        const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
        return response.result.value;
      }
      return { send, errors, evaluate,
        async waitFor(expression) {
          const deadline = Date.now() + 15000;
          while (!await evaluate(expression)) {
            if (errors.length) throw new Error(errors.join('\n'));
            if (Date.now() > deadline) throw new Error('Browser condition timed out: ' + expression);
            await delay(30);
          }
        },
        async close() { listeners.delete(listener); await client.send('Target.closeTarget', { targetId }); }
      };
    } };
  } catch (error) { await close(); throw error; }
}
module.exports = { launchChromium };
