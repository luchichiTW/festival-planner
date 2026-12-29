// The headless Chrome the scripts and tests open (scripts/lib/chrome.mjs): which one, and that none is left behind.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath } from '../scripts/lib/chrome.mjs';

const DRIVER = fileURLToPath(new URL('../scripts/lib/chrome.mjs', import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-chrome-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

test('Chrome for Testing, its newest version; never the Chrome in /Applications', () => {
  const home = path.join(tmp, 'home');
  assert.throws(() => chromePath({ env: {}, home }), /Chrome for Testing/);
  const put = (v) => {
    const f = path.join(home, '.cache/puppeteer/chrome', v, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '');
    return f;
  };
  put('mac_arm-99.0.1.0');
  const newest = put('mac_arm-161.0.8219.4');
  assert.equal(chromePath({ env: {}, home }), newest);
  assert.equal(chromePath({ env: { CHROME_PATH: DRIVER }, home }), DRIVER);
  assert.throws(() => chromePath({ env: { CHROME_PATH: '/nope' }, home }), /CHROME_PATH/);
  assert.doesNotMatch(fs.readFileSync(DRIVER, 'utf8'), /\/Applications\/|google-chrome/);
});

// A run of its own that opens a page and then ends in some way. It leads its own process group, which its Chrome joins:
// the group is empty once both are gone, and stopping it touches nothing else on this computer.
const ENDS = { 'an error': "throw new Error('on purpose')", 'process.exit()': 'process.exit(0)', SIGINT: '', SIGTERM: '', SIGHUP: '' };
for (const [how, end] of Object.entries(ENDS)) {
  test(`no Chrome and no profile left after ${how}`, { skip: process.env.FP_E2E === '0' }, async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'run-'));
    const code = `const { launch } = await import(${JSON.stringify(DRIVER)}); const c = await launch(); await c.newPage(); console.log('open'); ${end || 'setInterval(() => {}, 1000)'};`;
    const run = spawn(process.execPath, ['--input-type=module', '-e', code], { detached: true, env: { ...process.env, TMPDIR: dir }, stdio: ['ignore', 'pipe', 'ignore'] });
    const ended = new Promise((resolve) => run.once('exit', resolve));
    // EPERM is macOS's answer while the group's last processes have ended but are not cleared away yet: not empty, look again.
    const group = (signal) => { try { return process.kill(-run.pid, signal); } catch (e) { if (e.code === 'ESRCH') return false; if (e.code === 'EPERM') return true; throw e; } };
    try {
      let out = '';
      await Promise.race([ended, new Promise((resolve) => run.stdout.on('data', (d) => { out += d; if (out.includes('open')) resolve(); }))]);
      assert.match(out, /open/, 'Chrome opened');
      if (!end) run.kill(how);
      await ended;
      for (let i = 0; i < 30 && group(0); i += 1) await new Promise((r) => setTimeout(r, 100));
      assert.equal(group(0), false, 'no process');
      assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('fp-chrome-')), [], 'no folder');
    } finally {
      group('SIGKILL');
    }
  });
}
