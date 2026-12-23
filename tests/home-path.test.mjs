// features.homePath: opened from the Home Screen, the page shows its address as /<slug>/home/, so the anonymous visit
// count (which only sees the path) tells Home Screen opens apart from browser visits. The first Home Screen open on a
// phone shows /<slug>/home/first/ instead, so the count also says how many phones opened it: the phone keeps one
// "counted" mark in localStorage (fp:<slug>:home-counted), never sent anywhere. No cookie, no id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { loadEvent } from '../scripts/validate.mjs';
import { buildEvent } from '../scripts/build.mjs';
import { plannerWithLineup } from './helpers.mjs';

function built(e) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-home-'));
  buildEvent(e, { out, artifactOut: out + '-art' });
  const site = path.join(out, e.slug);
  const read = (f) => fs.readFileSync(path.join(site, f), 'utf8');
  const has = (f) => fs.existsSync(path.join(site, f));
  return { out, read, has, done: () => { fs.rmSync(out, { recursive: true, force: true }); fs.rmSync(out + '-art', { recursive: true, force: true }); } };
}

// Runs the page's own head script with a made-up address and display mode; returns the address it leaves.
function run(html, { path: p, standalone, search = '', hash = '', store = new Map(), visibility = 'visible' }) {
  const src = /<script>(\(function \(\) \{ \/\* homePath[\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(src, 'the head script');
  const loc = { pathname: p, search, hash };
  const calls = [];
  vm.runInNewContext(src, {
    location: loc,
    document: { visibilityState: visibility },
    navigator: { standalone: standalone === 'ios' ? true : undefined },
    matchMedia: (q) => ({ matches: standalone === 'android' && q === '(display-mode: standalone)' }),
    window: {},
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); } },
    history: { state: null, replaceState: (s, t, u) => { calls.push(u); loc.pathname = u.replace(/[?#].*$/, ''); } },
    console,
  });
  return { path: loc.pathname, calls, store };
}

test('from the Home Screen the lineup page is /<slug>/home/; in the browser it stays /<slug>/', () => {
  const e = loadEvent('megaport2027');
  assert.equal(e.event.features?.homePath, true);
  const b = built(e);
  try {
    const html = b.read('index.html');
    // Right after <meta charset>, before anything with a relative address: the base keeps icons, the manifest, the
    // service worker and the guide pictures where they are whichever address the page shows.
    const head = html.slice(0, html.indexOf('</head>'));
    const at = head.indexOf('<base href="/megaport2027/">');
    assert.ok(at > 0 && at < head.indexOf('<title>'), 'base first');
    assert.ok(head.indexOf('/* homePath') < head.search(/(href|src)="(?!https?:|\/)/), 'script before any relative address');
    // The same page answers at /home/ (a reload from the Home Screen); it is not a second page for search engines.
    assert.equal(b.read('home/index.html'), html);
    assert.equal(b.read('home/first/index.html'), html);
    assert.match(html, /<link rel="canonical" href="https:\/\/chiparashi\.tw\/megaport2027\/">/);
    // Offline: the service worker answers /home/ with the cached page, and does not cache a second copy.
    const sw = b.read('sw.js');
    assert.match(sw, /`\$\{SCOPE_PATH\}home\/`/);
    assert.match(sw, /`\$\{SCOPE_PATH\}home\/first\/`/);
    assert.doesNotMatch(sw, /"home\/(first\/)?index\.html"/);

    // The first Home Screen open on this phone: /home/first/, and the phone remembers it was counted.
    const KEY = 'fp:megaport2027:home-counted';
    const first = run(html, { path: '/megaport2027/', standalone: 'ios' });
    assert.deepEqual(first.calls, ['/megaport2027/home/first/']);
    assert.deepEqual([...first.store], [[KEY, '1']], 'one mark, no id');
    // Every open after that: /home/. A reload of /home/first/ is not a first open again.
    assert.deepEqual(run(html, { path: '/megaport2027/', standalone: 'ios', store: first.store }).calls, ['/megaport2027/home/']);
    assert.deepEqual(run(html, { path: '/megaport2027/home/first/', standalone: 'ios', store: first.store }).calls, ['/megaport2027/home/']);
    assert.deepEqual(run(html, { path: '/megaport2027/home/', standalone: 'ios', store: first.store }).calls, [], 'a reload changes nothing');
    assert.equal(run(html, { path: '/megaport2027/', standalone: 'android' }).path, '/megaport2027/home/first/');
    // Loaded while the app is in the background (offline.js switches a new version in there): nobody opened it and the
    // report may never leave the phone, so it is not the first open. The next open on screen is, once.
    const bg = run(html, { path: '/megaport2027/home/', standalone: 'ios', visibility: 'hidden' });
    assert.equal(bg.path, '/megaport2027/home/');
    assert.equal(bg.store.size, 0, 'the mark is still free');
    assert.equal(run(html, { path: '/megaport2027/home/', standalone: 'ios', store: bg.store }).path, '/megaport2027/home/first/');
    assert.equal(run(html, { path: '/megaport2027/', standalone: 'ios', store: bg.store }).path, '/megaport2027/home/');
    // No localStorage (blocked): counted as a plain Home Screen open, never as a first one it cannot remember.
    const blocked = new Map(); blocked.get = blocked.has = () => { throw new Error('SecurityError'); };
    assert.deepEqual(run(html, { path: '/megaport2027/', standalone: 'ios', store: blocked }).calls, ['/megaport2027/home/']);
    assert.deepEqual(run(html, { path: '/megaport2027/', standalone: false }).calls, [], 'the browser keeps its address');
    // A /home/ link opened in the browser counts as a browser visit; the query and #fragment stay.
    // That is also how a link copied inside the Home Screen app (a backup link) works in the browser.
    assert.deepEqual(run(html, { path: '/megaport2027/home/', standalone: false, search: '?try', hash: '#x' }).calls, ['/megaport2027/?try#x']);
    assert.deepEqual(run(html, { path: '/megaport2027/home/first/', standalone: false }).calls, ['/megaport2027/']);
    // The browser never touches the mark.
    assert.equal(run(html, { path: '/megaport2027/', standalone: false }).store.size, 0);
    // Other pages under the event (artist pages) are left alone.
    assert.deepEqual(run(html, { path: '/megaport2027/artists/x/', standalone: 'ios' }).calls, []);
  } finally { b.done(); }
});

test('the planner does the same when the event turns homePath on, and nothing changes for events without it', () => {
  const { e } = plannerWithLineup('homeplanner');
  const off = built(e);
  try {
    assert.doesNotMatch(off.read('index.html'), /<base |homePath/);
    assert.equal(off.has('home/index.html'), false);
    assert.doesNotMatch(off.read('sw.js'), /home\//);
  } finally { off.done(); }
  e.event = { ...e.event, features: { ...e.event.features, homePath: true } };
  const on = built(e);
  try {
    const html = on.read('index.html');
    assert.ok(html.indexOf('<base href="/homeplanner/">') < html.indexOf('<title>'));
    assert.equal(on.read('home/index.html'), html);
    assert.equal(on.read('home/first/index.html'), html);
    assert.equal(run(html, { path: '/homeplanner/', standalone: 'ios' }).path, '/homeplanner/home/first/');
  } finally { on.done(); }
});
