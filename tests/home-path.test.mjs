// features.homePath: opened from the Home Screen, the page shows its address as /<slug>/home/, so the anonymous visit
// count (which only sees the path) tells Home Screen opens apart from browser visits. Nothing is stored on the phone
// and no id is made: the page only renames its own address before the count reads it.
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
function run(html, { path: p, standalone, search = '', hash = '' }) {
  const src = /<script>(\(function \(\) \{ \/\* homePath[\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(src, 'the head script');
  const loc = { pathname: p, search, hash };
  const calls = [];
  vm.runInNewContext(src, {
    location: loc,
    navigator: { standalone: standalone === 'ios' ? true : undefined },
    matchMedia: (q) => ({ matches: standalone === 'android' && q === '(display-mode: standalone)' }),
    window: {},
    history: { state: null, replaceState: (s, t, u) => { calls.push(u); loc.pathname = u.replace(/[?#].*$/, ''); } },
    console,
  });
  return { path: loc.pathname, calls };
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
    assert.match(html, /<link rel="canonical" href="https:\/\/chiparashi\.tw\/megaport2027\/">/);
    // Offline: the service worker answers /home/ with the cached page, and does not cache a second copy.
    const sw = b.read('sw.js');
    assert.match(sw, /`\$\{SCOPE_PATH\}home\/`/);
    assert.doesNotMatch(sw, /"home\/index\.html"/);

    assert.deepEqual(run(html, { path: '/megaport2027/', standalone: 'ios' }), { path: '/megaport2027/home/', calls: ['/megaport2027/home/'] });
    assert.deepEqual(run(html, { path: '/megaport2027/', standalone: 'android' }).path, '/megaport2027/home/');
    assert.deepEqual(run(html, { path: '/megaport2027/home/', standalone: 'ios' }).calls, [], 'a reload changes nothing');
    assert.deepEqual(run(html, { path: '/megaport2027/', standalone: false }).calls, [], 'the browser keeps its address');
    // A /home/ link opened in the browser counts as a browser visit; the query and #fragment stay.
    // That is also how a link copied inside the Home Screen app (a backup link) works in the browser.
    assert.deepEqual(run(html, { path: '/megaport2027/home/', standalone: false, search: '?try', hash: '#x' }).calls, ['/megaport2027/?try#x']);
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
    assert.equal(run(html, { path: '/homeplanner/', standalone: 'ios' }).path, '/homeplanner/home/');
  } finally { on.done(); }
});
