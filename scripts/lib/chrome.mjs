// Minimal headless-Chrome driver over the DevTools protocol — no packages, just Chrome for Testing.
// Used by scripts/icons.mjs, og.mjs, board.mjs (render pictures) and the browser tests (phone width).
// Never the Chrome in /Applications: a headless one left running there keeps the person's own Chrome from opening.
// Set CHROME_PATH to use another build.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Where Puppeteer (@puppeteer/browsers) and Playwright keep Chrome for Testing, on a Mac and on Linux.
const MAC_APP = 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const INSTALLED = [
  ['.cache/puppeteer/chrome', [`chrome-mac-arm64/${MAC_APP}`, `chrome-mac-x64/${MAC_APP}`, 'chrome-linux64/chrome']],
  ['Library/Caches/ms-playwright', [`chrome-mac-arm64/${MAC_APP}`, `chrome-mac-x64/${MAC_APP}`]],
  ['.cache/ms-playwright', ['chrome-linux64/chrome']],
];

// The first of those places that has one; its newest version.
export function chromePath({ env = process.env, home = os.homedir() } = {}) {
  if (env.CHROME_PATH) {
    if (!fs.existsSync(env.CHROME_PATH)) throw new Error(`CHROME_PATH 指到的檔案不存在：${env.CHROME_PATH}`);
    return env.CHROME_PATH;
  }
  for (const [dir, apps] of INSTALLED) {
    const root = path.join(home, dir);
    if (!fs.existsSync(root)) continue;
    const versions = fs.readdirSync(root).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    const found = versions.flatMap((v) => apps.map((app) => path.join(root, v, app))).find((f) => fs.existsSync(f));
    if (found) return found;
  }
  throw new Error('找不到 Chrome for Testing。安裝：npx @puppeteer/browsers install chrome@stable --path ~/.cache/puppeteer（或設定 CHROME_PATH）');
}

// Every Chrome this process started and has not closed. However the process ends — an error, process.exit(), Ctrl-C, a
// kill — they go with it, and so do their temporary profiles.
const running = new Set();
const SIGNALS = { SIGHUP: 1, SIGINT: 2, SIGTERM: 15 };
const killAll = () => { for (const c of running) c.kill(); for (const c of running) c.removeProfile(); };
const onSignal = (signal) => process.exit(128 + SIGNALS[signal]); // → 'exit' → killAll
function track(c) {
  if (!running.size) { process.on('exit', killAll); for (const s of Object.keys(SIGNALS)) process.on(s, onSignal); }
  running.add(c);
}
function untrack(c) {
  if (!running.delete(c) || running.size) return;
  process.off('exit', killAll);
  for (const s of Object.keys(SIGNALS)) process.off(s, onSignal);
}

// Talks over a pipe, not a port: when this process is gone, even killed with SIGKILL, the pipe closes and Chrome quits.
class Connection {
  constructor(input, output) {
    this.input = input;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Set();
    let parts = [];
    output.on('data', (chunk) => {
      let from = 0;
      for (let end = chunk.indexOf(0); end >= 0; end = chunk.indexOf(0, from)) { // each message ends with a zero byte
        parts.push(chunk.subarray(from, end));
        this.receive(JSON.parse(Buffer.concat(parts).toString()));
        parts = [];
        from = end + 1;
      }
      parts.push(chunk.subarray(from));
    });
  }
  receive(msg) {
    if (msg.id && this.pending.has(msg.id)) {
      const { resolve, reject, method } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
      else resolve(msg.result);
    } else if (msg.method) {
      for (const fn of this.listeners) fn(msg);
    }
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, method }));
  }
}

export class Page {
  constructor(conn, sessionId, targetId) {
    this.conn = conn;
    this.sessionId = sessionId;
    this.targetId = targetId;
    this.events = [];
    conn.listeners.add((m) => { if (m.sessionId === sessionId) this.events.push(m); });
  }
  send(method, params) { return this.conn.send(method, params, this.sessionId); }
  // Resolves with the first event of this name that arrives after the call (or matches pred).
  waitFor(method, pred = () => true, ms = 15000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.conn.listeners.delete(fn); reject(new Error(`timeout waiting for ${method}`)); }, ms);
      const fn = (m) => {
        if (m.sessionId === this.sessionId && m.method === method && pred(m.params)) {
          clearTimeout(t);
          this.conn.listeners.delete(fn);
          resolve(m.params);
        }
      };
      this.conn.listeners.add(fn);
    });
  }
  async goto(url, { waitUntil = 'Page.loadEventFired' } = {}) {
    const loaded = this.waitFor(waitUntil);
    const r = await this.send('Page.navigate', { url });
    if (r.errorText) throw new Error(`navigate ${url}: ${r.errorText}`);
    await loaded;
  }
  async reload() {
    const loaded = this.waitFor('Page.loadEventFired');
    await this.send('Page.reload', { ignoreCache: false });
    await loaded;
  }
  // Evaluates an expression (or a function source with args) in the page and returns its JSON value.
  async eval(expr, ...args) {
    const expression = typeof expr === 'function' ? `(${expr})(...${JSON.stringify(args)})` : expr;
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(`eval: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
  }
  async until(fn, { ms = 10000, every = 100, args = [] } = {}) {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
      last = await this.eval(fn, ...args).catch((e) => e);
      if (last && !(last instanceof Error)) return last;
      await sleep(every);
    }
    throw new Error(`until: condition not met within ${ms} ms (${fn.toString().slice(0, 120)}) last=${last instanceof Error ? last.message : JSON.stringify(last)}`);
  }
  async screenshot(file, clip) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}), captureBeyondViewport: !!clip });
    if (file) fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    return Buffer.from(r.data, 'base64');
  }
  // Center of the first element matching the selector, in CSS pixels, scrolled onto the screen.
  // Re-checks after two frames: the page may still be scrolling itself (e.g. the board's scroll on startup).
  async center(selector) {
    await this.send('Page.bringToFront'); // input only reaches the front tab
    for (let i = 0; i < 4; i++) {
      const c = await this.eval(async (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        return { x, y, on: x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight };
      }, selector);
      if (!c) throw new Error(`no element ${selector}`);
      if (c.on) return { x: c.x, y: c.y };
    }
    throw new Error(`${selector} stays off screen`);
  }
  async tap(selector) {
    const { x, y } = await this.center(selector);
    if (process.env.FP_DEBUG) console.log('tap', selector, x, y, await this.eval(`(() => { const e = document.elementFromPoint(${x}, ${y}); return e ? (e.closest('[data-id]')?.dataset.id || e.id || e.className) : null; })()`));
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async longPress(selector, ms = 650) {
    const { x, y } = await this.center(selector);
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await sleep(ms);
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  async type(text) { await this.send('Input.insertText', { text }); }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// userDataDir: reuse a profile (e.g. to reopen a site after its service worker installed); it is kept on close.
export async function launch({ args = [], userDataDir } = {}) {
  const dir = userDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'fp-chrome-'));
  // Chrome's helper processes can still be writing to the profile for a moment after it is gone: retry the removal.
  const removeProfile = () => { if (!userDataDir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); };
  let proc;
  let exited;
  let log = '';
  const own = { kill: () => proc?.kill('SIGKILL'), removeProfile }; // neither waits for anything: they run while the process exits
  const stop = async () => {
    try {
      proc?.kill('SIGKILL'); // does nothing when it has already quit
      await exited;
      removeProfile();
    } finally { untrack(own); }
  };
  track(own);
  let conn;
  try {
    proc = spawn(chromePath(), [
      '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${dir}`,
      '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
      '--disable-component-update', '--disable-sync', '--hide-scrollbars', '--mute-audio',
      '--use-mock-keychain', '--password-store=basic', // never asks for the person's keychain
      '--disable-features=OmniboxEverywhere', // no magnifier in the Mac's menu bar; Chrome reads only the last --disable-features
      ...args, 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
    let failed;
    const broken = new Promise((_, reject) => { failed = reject; });
    broken.catch(() => {}); // only matters while starting; read by the race below
    exited = new Promise((resolve) => {
      proc.once('error', (e) => { failed(e); resolve(); });
      proc.once('exit', (code, signal) => { failed(new Error(`Chrome exited (${code ?? signal}):\n${log}`)); resolve(); });
    });
    proc.stderr.on('data', (d) => { log = (log + d).slice(-4000); });
    proc.stdio[3].on('error', (e) => { log += `\npipe: ${e.message}`; }); // written to after Chrome quit; 'exit' tells
    conn = new Connection(proc.stdio[3], proc.stdio[4]);
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Chrome did not start:\n${log}`)), 15000); });
    try { await Promise.race([conn.send('Browser.getVersion'), broken, late]); } finally { clearTimeout(timer); }
  } catch (e) {
    await stop();
    throw e;
  }
  return {
    conn,
    // safeArea: { top, bottom, left, right } in CSS px, like an iPhone's notch and home indicator.
    // locale: what navigator.language reports (default zh-TW, like the phones these pages are made for).
    async newPage({ width = 390, height = 844, scale = 3, mobile = true, touch = true, timezone, safeArea, locale = 'zh-TW' } = {}) {
      const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
      const page = new Page(conn, sessionId, targetId);
      await page.send('Page.enable');
      await page.send('Runtime.enable');
      await page.send('Network.enable');
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
      if (touch) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      if (timezone) await page.send('Emulation.setTimezoneOverride', { timezoneId: timezone });
      if (locale) await page.send('Emulation.setLocaleOverride', { locale });
      if (safeArea) await page.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 0, left: 0, right: 0, ...safeArea } });
      return page;
    },
    async close() {
      try {
        // Graceful first, so the profile (localStorage, caches) is written to disk; then make sure it's gone.
        conn.send('Browser.close').catch((e) => { log += `\n${e.message}`; });
        let timer;
        await Promise.race([exited, new Promise((r) => { timer = setTimeout(r, 3000); })]);
        clearTimeout(timer);
      } finally {
        await stop();
      }
    },
  };
}
