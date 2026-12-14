// A minimal Chrome DevTools Protocol client over --remote-debugging-pipe (file
// descriptors 3 and 4, NUL-separated JSON). Node standard library only.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const SEND_TIMEOUT_MS = 180000;

export class Browser {
  static async launch({ chrome, userDataDir }) {
    const args = [
      '--headless=new', '--remote-debugging-pipe', '--no-sandbox', '--disable-gpu',
      '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--disable-component-update', '--disable-sync', '--disable-extensions', '--disable-default-apps',
      // --disable-dev-shm-usage: a container's /dev/shm is small (64 MB here), and without this flag the
      // page crashed at random in about one run in three of the file-reading tests (2026-12-13).
      '--mute-audio', '--hide-scrollbars', '--disable-dev-shm-usage', '--user-data-dir=' + userDataDir, 'about:blank'
    ];
    const proc = spawn(chrome, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
    const b = new Browser(proc);
    await b.send('Browser.getVersion');
    return b;
  }

  constructor(proc) {
    this.proc = proc;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    this.stderr = '';
    proc.stderr.on('data', (d) => { this.stderr = (this.stderr + d).slice(-400000); });
    this.out = proc.stdio[3];
    let buf = Buffer.alloc(0);
    proc.stdio[4].on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      let i;
      while ((i = buf.indexOf(0)) >= 0) {
        const msg = JSON.parse(buf.subarray(0, i).toString('utf8'));
        buf = buf.subarray(i + 1);
        this.dispatch(msg);
      }
    });
    proc.on('exit', () => {
      for (const { reject, timer } of this.pending.values()) { clearTimeout(timer); reject(new Error('chromium exited: ' + this.stderr)); }
      this.pending.clear();
    });
  }

  dispatch(msg) {
    if (msg.id && this.pending.has(msg.id)) {
      const { resolve, reject, method, timer } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(timer);
      if (msg.error) reject(new Error(method + ': ' + msg.error.message));
      else resolve(msg.result);
      return;
    }
    // A page that crashed answers nothing more: fail what waits on it now, with the reason.
    if (msg.method === 'Inspector.targetCrashed' || msg.method === 'Target.targetCrashed') {
      process.stderr.write('[cdp] the page crashed (' + msg.method + '); the browser said: ' + (this.stderr.split('\n').filter((l) => /FATAL|signal|SEGV|CHECK|bad_message|[Kk]ill|renderer|ERROR/.test(l) && !/gcm|registration_request|dbus/.test(l)).slice(-6).join(' | ').slice(0, 900) || 'nothing but crash-reporter warnings') + '\n');
      for (const [id, w] of this.pending) {
        if (msg.sessionId && w.sessionId !== msg.sessionId) continue;
        this.pending.delete(id); clearTimeout(w.timer); w.reject(new Error(w.method + ': the page crashed'));
      }
    }
    for (const l of this.listeners) l(msg);
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      // No command waits for ever: a browser that died or hung under load fails the test with a
      // sentence, where it used to hang the whole run (seen 2026-12-13, four runs at once).
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        process.stderr.write('[cdp] no answer to ' + method + ' in ' + SEND_TIMEOUT_MS / 1000 + ' s\n');
        reject(new Error(method + ': no answer from the browser in ' + SEND_TIMEOUT_MS / 1000 + ' s'));
      }, SEND_TIMEOUT_MS);
      timer.unref();
      this.pending.set(id, { resolve, reject, method, timer, sessionId });
      this.out.write(JSON.stringify(msg) + '\0');
    });
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  waitEvent(method, pred = () => true, timeout = 30000, sessionId) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new Error('timeout waiting for ' + method)); }, timeout);
      const off = this.on((m) => {
        if (m.method === method && (sessionId === undefined || m.sessionId === sessionId) && pred(m.params)) {
          clearTimeout(timer); off(); resolve(m.params);
        }
      });
    });
  }

  async newPage() {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const p = new Page(this, sessionId, targetId);
    await p.init();
    return p;
  }

  // Each expected download goes into its own fresh folder; resolves with the saved path.
  async expectDownload(dir, timeout = 120000) {
    await this.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir, eventsEnabled: true });
    let name = null;
    const off = this.on((m) => { if (m.method === 'Browser.downloadWillBegin') name = m.params.suggestedFilename; });
    const done = this.waitEvent('Browser.downloadProgress', (p) => p.state === 'completed' || p.state === 'canceled', timeout);
    return {
      done: done.then((p) => {
        off();
        if (p.state !== 'completed') throw new Error('download ' + p.state);
        return { name, path: dir + '/' + name };
      })
    };
  }

  async close() {
    if (this.proc.exitCode !== null) return;
    const exited = new Promise((r) => this.proc.once('exit', r));
    try { await this.send('Browser.close'); } catch (e) { /* already gone */ }
    const timer = setTimeout(() => this.proc.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(timer);
  }
}

export class Page {
  constructor(browser, sessionId, targetId) {
    this.b = browser;
    this.sessionId = sessionId;
    this.targetId = targetId;
    this.requests = [];
    this.logs = [];
    this.exceptions = [];
    this.dialogs = [];
    browser.on((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Page.javascriptDialogOpening') {
        this.dialogs.push(m.params.type + ': ' + m.params.message);
        this.acceptDialog(m.params.type);
      }
      if (m.method === 'Network.requestWillBeSent') this.requests.push({ url: m.params.request.url, type: m.params.type });
      if (m.method === 'Log.entryAdded') this.logs.push(m.params.entry);
      if (m.method === 'Runtime.consoleAPICalled') this.logs.push({ source: 'console', level: m.params.type, text: m.params.args.map((a) => a.value).join(' ') });
      if (m.method === 'Runtime.exceptionThrown') this.exceptions.push(m.params.exceptionDetails);
    });
  }

  send(method, params) { return this.b.send(method, params, this.sessionId); }

  async init() {
    await this.send('Page.enable');
    await this.send('Network.enable');
    await this.send('Runtime.enable');
    await this.send('Log.enable');
    await this.send('DOM.enable');
  }

  // Say yes to a dialog the page opened (its own "leave without saving?" among them). A dialog left
  // open blocks every later command, so a refused answer is tried again and written to stderr.
  async acceptDialog(type) {
    for (let i = 0; i < 40; i++) {
      try { await this.send('Page.handleJavaScriptDialog', { accept: true }); return; }
      catch (e) {
        process.stderr.write('[cdp] answering a ' + type + ' dialog failed (try ' + (i + 1) + '): ' + (e && e.message) + '\n');
        if (/No dialog is showing/.test(String(e && e.message))) return; // already closed
        await new Promise((r) => setTimeout(r, 50));
      }
    }
  }

  async goto(url, timeout = 60000) {
    if (url !== 'about:blank') await this.goto('about:blank'); // never a same-document (hash-only) navigation
    for (let i = 0; ; i++) {
      const loaded = this.b.waitEvent('Page.loadEventFired', () => true, timeout, this.sessionId);
      loaded.catch(() => {});
      const r = await this.send('Page.navigate', { url });
      if (!r.errorText) { await loaded; return; }
      process.stderr.write('[cdp] navigate to ' + (url === 'about:blank' ? url : 'the page') + ' failed (try ' + (i + 1) + '): ' + r.errorText + '\n');
      if (i >= 2) throw new Error('navigate: ' + r.errorText);
      await new Promise((res) => setTimeout(res, 250));
    }
  }

  // Runs a test-written expression in the headless test page (CDP Runtime.evaluate).
  // Only the test files call this, with fixed strings; no outside input reaches it.
  async eval(expression, { gesture = true } = {}) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: gesture });
    if (r.exceptionDetails) throw new Error('page: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    return r.result.value;
  }

  async waitFor(expression, timeout = 30000, interval = 20) {
    const t0 = Date.now();
    for (;;) {
      const v = await this.eval(expression, { gesture: false });
      if (v) return v;
      if (Date.now() - t0 > timeout) throw new Error('timeout waiting for: ' + expression);
      await new Promise((r) => setTimeout(r, interval));
    }
  }

  async click(id) {
    await this.eval('(() => { const e = document.getElementById(' + JSON.stringify(id) + '); if (!e) throw new Error("no element #" + ' + JSON.stringify(JSON.stringify(id)) + '); e.click(); })()');
  }

  // Keyboard: focus a field, type text as a person would, optionally press Enter.
  async type(id, text, enter = false) {
    await this.eval('document.getElementById(' + JSON.stringify(id) + ').focus()');
    await this.send('Input.insertText', { text });
    if (enter) await this.key('Enter', 13);
  }

  async key(key, code) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code, text: key === 'Enter' ? '\r' : undefined });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code });
  }

  async setFiles(selector, files) {
    const { root } = await this.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await this.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    await this.send('DOM.setFileInputFiles', { nodeId, files });
  }

  async size(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  }

  async screenshot(path, width, height) {
    await this.size(width, height);
    await new Promise((r) => setTimeout(r, 150));
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path, Buffer.from(data, 'base64'));
  }
}
