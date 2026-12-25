// Phone-width browser tests in headless Chrome (no packages; see scripts/lib/chrome.mjs).  node --test tests/
// Each test builds into a temp folder and serves it with scripts/serve.mjs, which redirects and caches like the live site.
// Set FP_E2E=0 to skip (e.g. on a machine without Chrome).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ROOT, loadEvent, lineupId, lineupOrder, tryoutRows, tryoutTimes } from '../scripts/validate.mjs';
import { brokenCodes, withCodes } from '../scripts/lib/codes.mjs';
import { build, buildEvent, buildSite, tryoutPlanner, LINEUP_SEARCH_MIN } from '../scripts/build.mjs';
import { keepGuides, tbaEvent, plannerWithLineup, lineupEvent, ownPictures, testPNG } from './helpers.mjs';
import { guideName } from '../scripts/lib/guides.mjs';
import { serve } from '../scripts/serve.mjs';
import { launch, sleep } from '../scripts/lib/chrome.mjs';

const SKIP = process.env.FP_E2E === '0';
const SLUG = 'vagabond2026';
const { schedule, artists, event: EV } = loadEvent(SLUG);
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const PRE_FESTIVAL = '2026-10-20T12:00:00+08:00';

let chrome;
// Requests to other sites. Allowed: data: URIs, and Cloudflare Web Analytics, which Cloudflare adds to the live pages
// at its edge (never in this repo, so the local server here never shows it).
const foreignOf = (urls, base) => urls.filter((u) => !u.startsWith(base) && !u.startsWith('data:') && !/^https:\/\/(static\.)?cloudflareinsights\.com\//.test(u));
// Claude wraps an artifact's HTML in this document skeleton before showing it (doctype, viewport, base styles).
const CLAUDE_FRAME = (html) => '<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}html{scroll-padding-top:env(safe-area-inset-top,0px)}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#fff;color:#000}img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style></head><body>\n' + html + '\n</body></html>';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-e2e-'));
after(async () => { if (chrome) await chrome.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

// A fresh site folder: dist/<slug>/ of the given build id, the original artifact at /orig/, the built one at /art/.
function site(name, buildId) {
  const root = path.join(tmp, name);
  process.env.FP_BUILD = buildId;
  try { build(SLUG, { out: root, artifactOut: path.join(tmp, `${name}-art`) }); } finally { delete process.env.FP_BUILD; }
  for (const [dirName, src] of [['orig', path.join(ROOT, 'events', SLUG, 'artifact', 'index.html')], ['art', path.join(tmp, `${name}-art`, SLUG, 'index.html')]]) {
    fs.mkdirSync(path.join(root, dirName), { recursive: true });
    fs.writeFileSync(path.join(root, dirName, 'index.html'), CLAUDE_FRAME(fs.readFileSync(src, 'utf8')));
  }
  return root;
}
// The same planner with pictures of our own behind the map button (the festival's are only linked).
function pictureSite(name, buildId = 'e2e-pictures') {
  const root = path.join(tmp, name);
  process.env.FP_BUILD = buildId;
  try { buildEvent(ownPictures(path.join(tmp, `${name}-img`)), { out: root, artifactOut: path.join(tmp, `${name}-art`) }); } finally { delete process.env.FP_BUILD; }
  return root;
}
// Another site's picture server: every address is a picture, and no headers allow other sites to read it.
// The tests never ask the festival's own site.
async function pictureServer() {
  const asked = [];
  const server = http.createServer((q, r) => {
    asked.push([q.url, q.headers.referer]);
    r.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }).end(testPNG(900, 1200));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  let open = true;
  const close = async () => { if (!open) return; open = false; server.closeAllConnections(); await new Promise((r) => server.close(r)); };
  servers.push({ close });
  return { asked, close, at: `http://127.0.0.1:${server.address().port}` };
}
// megaport2026 with its pictures on that server, built into `root`.
function theirSite(root, buildId, at, names) {
  const e = loadEvent(MP);
  e.venue.images = names.map((n, i) => ({ label: n, url: `${at}/${n}.png`, ...(i ? {} : { map: true }) }));
  process.env.FP_BUILD = buildId;
  try { buildEvent(e, { out: root, artifactOut: `${root}-art` }); } finally { delete process.env.FP_BUILD; }
}
let picturesRoot;
async function pictureOrigin() {
  picturesRoot ||= pictureSite('pictures');
  const s = await serve({ root: picturesRoot, port: 0 });
  s.base = `http://127.0.0.1:${s.port}`;
  servers.push(s);
  return s;
}
const rebuild = (root, buildId) => {
  process.env.FP_BUILD = buildId;
  try { build(SLUG, { out: root, artifactOut: path.join(tmp, 'rebuild-art') }); } finally { delete process.env.FP_BUILD; }
};

// The add-to-home-screen card's count (pwa.js): shown three times today, so not again today. FULL_JS makes it in the page.
const FULL = '__shown-3-today__';
const FULL_JS = "JSON.stringify({ d: new Date().getFullYear() + '-' + (new Date().getMonth() + 1) + '-' + new Date().getDate(), n: 3 })";

// A card that slides in: wait until it has stopped before measuring where it is.
const CARD_IN = () => Promise.all([...document.querySelectorAll('.lp-card, .sheet')].flatMap((e) => e.getAnimations()).map((a) => a.finished.catch(() => {}))).then(() => true);

// Page with the festival clock set to `time` and a controllable page visibility (window.__fpSetVis).
// The first-visit walkthrough is marked as seen unless `onboard` is set; `seed` puts other values in localStorage
// (only where nothing is saved yet); `ua` is [userAgent, platform]; `standalone` opens it as from the home screen.
async function open(url, { time = PRE_FESTIVAL, timezone = 'Asia/Taipei', safeArea, theme, width, height, mobile, onboard = false, seed = {}, ua, standalone = false, ready = () => document.querySelectorAll('#grid .block').length > 0 } = {}) {
  const page = await chrome.newPage({ timezone, safeArea, width, height, mobile, touch: mobile !== false });
  if (theme) await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
  if (ua) await page.send('Emulation.setUserAgentOverride', { userAgent: ua[0], platform: ua[1] });
  const t = Date.parse(time);
  const stored = { ...(onboard ? {} : Object.fromEntries(['vagabond2026', 'megaport2026', 'megaport2027', 'lineuplong'].flatMap((s) => [[`fp:${s}:onboard`, '1'], [`fp:${s}:install-hint`, FULL]]))), ...seed };
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    // Headless Chrome offers to install the local site by itself; only a test's own offer (__fake) gets through.
    window.addEventListener('beforeinstallprompt', (e) => { if (!e.__fake) e.stopImmediatePropagation(); }, true);
    ${standalone ? "Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true });" : ''}
    const off = ${t} - Date.now(); const R = Date;
    function D(...a) { if (!new.target) return new R(R.now() + off).toString(); return a.length ? new R(...a) : new R(R.now() + off); }
    D.prototype = R.prototype; D.now = () => R.now() + off; D.parse = R.parse; D.UTC = R.UTC; globalThis.Date = D;
    // After the clock: FULL is "the add-to-home-screen card was shown three times today" on that day.
    try { for (const [k, v] of Object.entries(${JSON.stringify(stored)})) if (localStorage.getItem(k) === null) localStorage.setItem(k, v === ${JSON.stringify(FULL)} ? ${FULL_JS} : v); } catch (e) { /* opaque origin */ }
    let v = 'visible';
    Object.defineProperty(Document.prototype, 'visibilityState', { get: () => v, configurable: true });
    Object.defineProperty(Document.prototype, 'hidden', { get: () => v === 'hidden', configurable: true });
    window.__fpSetVis = (x) => { v = x; document.dispatchEvent(new Event('visibilitychange')); };
    Object.defineProperty(Navigator.prototype, 'language', { get: () => 'zh-TW', configurable: true }); // a Taiwanese phone
  })();` });
  await page.goto(url);
  await page.until(ready);
  // Let the app's own first-frame scroll (scrollBoard) happen before the test touches anything.
  await page.send('Page.bringToFront');
  await page.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  return page;
}
const closePage = (page) => chrome.conn.send('Target.closeTarget', { targetId: page.targetId });
// For pages opened without open(): the first-visit walkthrough already seen, so it doesn't cover the page.
const SEEN = `try { for (const s of ['vagabond2026', 'megaport2026']) { localStorage.setItem('fp:' + s + ':onboard', '1'); localStorage.setItem('fp:' + s + ':install-hint', ${FULL_JS}); } } catch (e) {}`;
// Each test gets its own origin (a new port on the shared folder), so storage and service workers never leak between tests.
const servers = [];
async function origin() {
  const s = await serve({ root: mainRoot, port: 0 });
  s.base = `http://127.0.0.1:${s.port}`;
  servers.push(s);
  return s;
}
// Close every per-test server even when a test fails half-way (an open server keeps node:test from exiting).
after(async () => { for (const s of servers) await s.close().catch(() => {}); });

const readBoard = () => ({
  stages: [...document.querySelectorAll('#grid .sh b')].map((b) => b.textContent),
  cols: [...document.querySelectorAll('#grid .col')].map((c) => [...c.querySelectorAll('.block')].map((b) => [
    b.querySelector('.nt')?.textContent || '', b.querySelector('.nm').textContent, b.querySelector('.tm').textContent, b.style.top, b.style.height,
  ])),
});

let mainRoot; // shared read-only site for most tests
let main;
before(async () => {
  if (SKIP) return;
  chrome = await launch();
  mainRoot = site('main', 'e2e-main');
  process.env.FP_BUILD = 'e2e-main';
  try {
    build('megaport2026', { out: mainRoot, artifactOut: path.join(tmp, 'main-mp-art') });
    buildEvent(lineupEvent(), { out: mainRoot, artifactOut: path.join(tmp, 'main-mp-art') });
    buildEvent(tbaEvent('tbaexample'), { out: mainRoot, artifactOut: path.join(tmp, 'main-mp-art') });
    buildEvent(longLineup('lineuplong'), { out: mainRoot, artifactOut: path.join(tmp, 'main-mp-art') });
    buildEvent(plannerWithLineup('wantexample').e, { out: mainRoot, artifactOut: path.join(tmp, 'main-mp-art') });
  } finally { delete process.env.FP_BUILD; }
  buildSite({ out: mainRoot });
  main = await origin();
});
after(async () => { if (main) await main.close(); });

test('AC-01 /vagabond2026 redirects and both days match the artifact', { skip: SKIP }, async () => {
  const r = await fetch(`${main.base}/${SLUG}`, { redirect: 'manual' });
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('location'), `/${SLUG}/`);
  const orig = await open(`${main.base}/orig/`);
  const mine = await open(`${main.base}/${SLUG}`);
  assert.equal(await mine.eval('location.pathname'), `/${SLUG}/`);
  for (const day of [1, 2]) {
    for (const p of [orig, mine]) { await p.tap(`#day${day}`); await p.until((d) => document.getElementById(`day${d}`).getAttribute('aria-pressed') === 'true', { args: [day] }); }
    const a = await orig.eval(readBoard);
    const b = await mine.eval(readBoard);
    assert.deepEqual(b, a, `day ${day} board differs from the artifact`);
    assert.equal(b.cols.flat().length, schedule.filter((s) => s.day === day).length);
  }
  await closePage(orig);
  await closePage(mine);
});

test('AC-02 festival day: opens on today (festival time zone), now line, playing/ended, next up', { skip: SKIP }, async () => {
  const main = await origin();
  // 15:30 in Tainan on day 2, seen from a phone set to New York time.
  const page = await open(`${main.base}/${SLUG}/`, { time: '2026-11-08T15:30:00+08:00', timezone: 'America/New_York' });
  assert.equal(await page.eval(`document.getElementById('day2').getAttribute('aria-pressed')`), 'true');
  assert.equal(await page.eval(`document.querySelectorAll('#grid .nowline').length`), EV.stages.length);
  assert.equal(await page.eval(`document.querySelector('.nowtag').textContent`), '現在');
  const now = toMin('15:30');
  const day2 = schedule.filter((s) => s.day === 2);
  const expected = {
    ended: day2.filter((s) => toMin(s.end) <= now).map((s) => s.id).sort(),
    playing: day2.filter((s) => toMin(s.start) <= now && now < toMin(s.end)).map((s) => s.id).sort(),
  };
  const got = await page.eval(() => ({
    ended: [...document.querySelectorAll('.block.ended')].map((b) => b.dataset.id).sort(),
    playing: [...document.querySelectorAll('.block.playing')].map((b) => b.dataset.id).sort(),
  }));
  assert.deepEqual(got, expected);
  assert.equal(await page.eval(`document.getElementById('nextBar').hidden`), true);
  const live = expected.playing[0];
  const later = day2.find((s) => toMin(s.start) > now + 20).id;
  await page.tap(`.block[data-id="${live}"]`);
  await page.tap(`.block[data-id="${later}"]`);
  const bar = await page.eval(`document.getElementById('nextBar').innerText`);
  assert.match(bar, /演出中/);
  assert.match(bar, /下一場/);
  // One capsule, two lines; a tap goes to the next show (you're already at the one playing).
  assert.deepEqual(await page.eval(() => [...document.querySelectorAll('#nextBar .nx')].map((b) => [b.dataset.go, b.querySelectorAll('.nx-line').length])), [[later, 2]]);
  await page.tap('#nextBar .nx');
  await page.until((id) => document.querySelector(`.block[data-id="${id}"]`).classList.contains('located'), { args: [later] });
  await closePage(page);

  // Day 1 opens on day 1 even after day 2 was viewed; before the festival there is no now line or next-up bar.
  const d1 = await open(`${main.base}/${SLUG}/`, { time: '2026-11-07T13:00:00+08:00' });
  assert.equal(await d1.eval(`document.getElementById('day1').getAttribute('aria-pressed')`), 'true');
  await closePage(d1);
  const pre = await open(`${main.base}/${SLUG}/`);
  assert.equal(await pre.eval(`document.querySelectorAll('.nowline, .block.ended, .block.playing').length`), 0);
  assert.equal(await pre.eval(`document.getElementById('nextBar').hidden`), true);
  await closePage(pre);
  await main.close();
});

test('AC-03 picks, clashes, deciding, lottery, search, card, theme — and they survive a reload', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${SLUG}/`);
  // Day 1, 17:50–18:30: 鯤鯓 Sunny Day Service, 金鶴廳 公館青少年 and 小嘻門 Multiverse Music overlap.
  await page.tap('.block[data-id="d1-sunny-day-service"]');
  await page.tap('.block[data-id="d1-ggteens"]');
  const marks = await page.eval(() => ({
    sel: [...document.querySelectorAll('.block.sel')].map((b) => b.dataset.id).sort(),
    tags: [...document.querySelectorAll('.block.sel .hit-tag')].map((t) => t.textContent),
    clash: document.querySelector('.block[data-id="d1-multiverse-music"]').classList.contains('clash'),
    mineSub: document.getElementById('mineSub').textContent,
  }));
  assert.deepEqual(marks, { sel: ['d1-ggteens', 'd1-sunny-day-service'], tags: ['撞', '撞'], clash: true, mineSub: '2 組 · 撞 1' });

  await page.tap('#tabMine');
  await page.until(() => document.querySelector('.cluster .draw'));
  await page.tap('.choose[data-choose="d1-ggteens"]');
  await page.until(() => document.querySelector('.alt-row[data-id="d1-sunny-day-service"]'));
  assert.match(await page.eval(`document.querySelector('.cluster').innerText`), /已決定/);
  await page.tap('.redo');
  await page.until(() => document.querySelector('.cluster .draw'));
  await page.tap('.cluster .draw');
  await page.tap('[data-act="spin"]');
  await page.until(() => document.querySelector('[data-act="accept"]'), { ms: 15000 });
  await page.tap('[data-act="accept"]');
  await page.until(() => document.querySelectorAll('.alt-row').length === 1 && document.getElementById('mineSub').textContent === '2 組');

  // Search: Chinese, English, and the near-miss row (ana → ano).
  await page.tap('#searchBtn');
  await page.type('ana');
  const res = await page.eval(`document.getElementById('spRes').innerText`);
  assert.match(res, /^ana/m);
  assert.match(res, /名字相近[\s\S]*ano/);
  await page.eval(`document.getElementById('spInput').value = 'Sorry Youth'; document.getElementById('spInput').dispatchEvent(new Event('input'))`);
  assert.match(await page.eval(`document.getElementById('spRes').innerText`), /拍謝少年/);
  await page.tap('#spClose');

  // Long press → artist card with bio, sources and a recommended song per platform (players, not loaded here).
  await page.send('Network.setBlockedURLs', { urls: ['*open.spotify.com*', '*embed.music.apple.com*', '*youtube-nocookie.com*'] });
  await page.tap('#day1');
  await page.longPress('.block[data-id="d1-ano"]');
  await page.until(() => !document.getElementById('lpCard').hidden);
  const card = await page.eval(() => ({
    name: document.getElementById('lpName').textContent,
    bio: document.querySelector('#lpBio p').textContent,
    players: [...document.querySelectorAll('#lpEmbed [data-emb]')].map((b) => b.dataset.emb),
  }));
  assert.equal(card.name, 'ano');
  assert.equal(card.bio, artists.ano.bio || '目前沒有找到可靠的介紹資料。');
  assert.deepEqual(card.players, Object.keys(artists.ano.embeds));
  assert.equal(await page.eval(`document.querySelector('.block[data-id="d1-ano"]').classList.contains('sel')`), false, 'a long press is not a tap');
  // Once in the picks, the card has just the 移除 button: no 「已在我的」 line above it.
  await page.eval(() => document.querySelector('#lpCard [data-lp-act="add"]').click());
  await page.until(() => document.querySelector('#lpCard [data-lp-act="remove"]'));
  assert.deepEqual(await page.eval(() => ({ state: document.querySelector('#lpCard .lp-state'), text: /已在我的/.test(document.getElementById('lpCard').innerText), buttons: [...document.querySelectorAll('#lpCard [data-lp-act]')].map((b) => b.textContent) })), { state: null, text: false, buttons: ['移除'] });
  await page.eval(() => document.querySelector('#lpCard [data-lp-act="remove"]').click());
  await page.until(() => document.querySelector('#lpCard [data-lp-act="add"]'));
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.until(() => document.getElementById('lpCard').hidden);

  // Theme (the header icon) persists; picks and decisions persist. One tap shows the opposite of the system's look.
  const system = await page.eval(`matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'`);
  await page.tap('#themeBtn');
  const toggled = await page.eval(`document.documentElement.getAttribute('data-theme')`);
  assert.equal(toggled, system === 'dark' ? 'light' : 'dark');
  const snap = await page.eval(`JSON.stringify(FP.snapshot().picks.sort())`);
  await page.reload();
  await page.until(() => document.querySelectorAll('#grid .block').length > 0);
  assert.equal(await page.eval(`document.documentElement.getAttribute('data-theme')`), toggled);
  assert.equal(await page.eval(`JSON.stringify(FP.snapshot().picks.sort())`), snap);
  assert.equal(await page.eval(`localStorage.getItem('fp:${SLUG}:picks') !== null`), true, 'picks live under fp:<slug>:');
  await closePage(page);
  await main.close();
});

// Third-party players stay out of the tests: the cards still build their iframes, nothing loads.
const PLAYER_HOSTS = ['*open.spotify.com*', '*embed.music.apple.com*', '*youtube-nocookie.com*', '*streetvoice.com*'];
const EMBED_LINK = { spotify: 'spotify', spotifyTrack: 'spotify', appleMusic: 'apple', appleMusicSong: 'apple', youtube: 'youtube' };

test('AC-04 every card: no-bio message where data is missing, a player or a verified link per platform', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${SLUG}/`);
  await page.send('Network.setBlockedURLs', { urls: PLAYER_HOSTS });
  const split = (n) => n.split(/\s+(?:ft\.|×)\s+/).map((a) => a.trim()).filter(Boolean);
  for (const day of [1, 2]) {
    await page.tap(`#day${day}`);
    for (const s of schedule.filter((x) => x.day === day)) {
      const { x, y } = await page.center(`.block[data-id="${s.id}"]`);
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', clickCount: 1 });
      await page.until(() => !document.getElementById('lpCard').hidden);
      const people = s.note ? (artists[s.name] ? [s.name] : []) : split(s.name);
      const seen = await page.eval((n) => {
        const out = [];
        const tabs = [...document.querySelectorAll('[data-lp-tab]')];
        for (let i = 0; i < Math.max(1, n); i++) {
          if (tabs[i]) tabs[i].click();
          out.push({
            bio: document.querySelector('#lpBio p')?.textContent || '',
            none: !!document.querySelector('#lpBio .lp-none'),
            links: [...document.querySelectorAll('#lpPlat a')].map((a) => a.getAttribute('href')),
            players: [...document.querySelectorAll('#lpEmbed [data-emb]')].map((b) => b.dataset.emb),
            frame: document.querySelector('#lpEmbed iframe')?.getAttribute('src') || '',
          });
        }
        return out;
      }, people.length);
      if (!people.length) {
        assert.ok(seen[0].none, `${s.id}: talk without data shows the no-bio message`);
      }
      people.forEach((name, i) => {
        const a = artists[name];
        if (a?.bio) assert.equal(seen[i].bio, a.bio, `${s.id} / ${name}: bio`);
        else assert.ok(seen[i].none, `${s.id} / ${name}: no-bio message`);
        const played = Object.keys(a?.embeds || {});
        const covered = new Set(played.map((k) => EMBED_LINK[k]));
        const links = Object.entries(a?.links || {}).filter(([k]) => !covered.has(k)).map(([, u]) => u);
        assert.deepEqual(seen[i].links.sort(), links.sort(), `${s.id} / ${name}: links for platforms without a player`);
        if (played.length > 1) assert.deepEqual(seen[i].players, played, `${s.id} / ${name}: one tab per player`);
        if (played.length) assert.ok(seen[i].frame.includes(a.embeds[played[0]].split('?i=')[0]), `${s.id} / ${name}: first player shows the picked song`);
        else assert.equal(seen[i].frame, '', `${s.id} / ${name}: no player without picks`);
      });
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await page.until(() => document.getElementById('lpCard').hidden);
    }
  }
  await closePage(page);
  await main.close();
});

test('TD-01 backup links made by the artifact restore on the website, by link and by paste', { skip: SKIP }, async () => {
  const main = await origin();
  // The artifact encodes a bit per show in its own board order — that order is each show's seq.
  const ids = ['d1-ano', 'd2-sunset-rollercoaster', 'd2-yenboi', 'd1-gao-xiao-gao-talk'];
  let n = 0n;
  for (const id of ids) n |= 1n << BigInt(schedule.find((s) => s.id === id).seq);
  const token = `p1-${n.toString(36)}`;
  // The artifact itself agrees on what the token means.
  const orig = await open(`${main.base}/orig/#${token}`);
  const origNames = await orig.eval(`JSON.parse(localStorage.getItem('vagabond26:picks')).picks.length`);
  assert.equal(origNames, ids.length);
  await closePage(orig);

  const page = await open(`${main.base}/${SLUG}/#${token}`);
  assert.deepEqual(await page.eval(`FP.snapshot().picks.sort()`), [...ids].sort());
  assert.equal(await page.eval('location.hash'), '', 'the token is dropped from the address');
  assert.match(await page.eval(`document.getElementById('toast').textContent`), /已從連結還原 4 組/);

  // Paste: with picks already there, it asks before replacing.
  await page.tap('#tabMine');
  await page.until(() => document.getElementById('importBtn'));
  await page.tap('#importBtn');
  await page.eval((t) => { document.getElementById('importText').value = `https://claude.ai/artifact/abc#${t}`; }, `p1-${(1n << 5n).toString(36)}`);
  await page.tap('[data-act="import"]');
  await page.until(() => document.querySelector('[data-act="use-link"]'));
  await page.tap('[data-act="use-link"]');
  assert.deepEqual(await page.eval(`FP.snapshot().picks`), ['d1-ano']);
  await closePage(page);
  await main.close();
});

test('AC-08 loading the page only talks to its own origin', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await chrome.newPage();
  const urls = [];
  chrome.conn.listeners.add((m) => { if (m.sessionId === page.sessionId && m.method === 'Network.requestWillBeSent') urls.push(m.params.request.url); });
  await page.goto(`${main.base}/${SLUG}/`);
  await page.until(() => navigator.serviceWorker.controller !== null, { ms: 10000 });
  await sleep(500);
  const foreign = foreignOf(urls, main.base);
  assert.deepEqual(foreign, []);
  assert.ok(urls.some((u) => u.endsWith('/fonts/display.woff2')), 'fonts come from the site itself');
  await closePage(page);
  await main.close();
});

test('P1-09 / AC-06 works offline after the first visit', { skip: SKIP }, async () => {
  const root = site('offline', 'e2e-offline');
  const srv = await serve({ root, port: 0 });
  const base = `http://127.0.0.1:${srv.port}`;
  const page = await open(`${base}/${SLUG}/`);
  await page.until(() => navigator.serviceWorker.controller !== null);
  await page.until(async () => (await caches.keys()).includes('fp-vagabond2026-e2e-offline'));
  await page.tap('.block[data-id="d1-nell"]');
  await srv.close(); // the network is gone
  await page.reload();
  await page.until(() => document.querySelectorAll('#grid .block').length > 0);
  const state = await page.eval(() => ({
    build: FP_EVENT.build, picks: FP.snapshot().picks, fonts: document.fonts.check('900 20px "Chiron GoRound TC"'),
  }));
  assert.deepEqual(state, { build: 'e2e-offline', picks: ['d1-nell'], fonts: true });
  // Behind the i button: the way to each stage is our own data, so it is there too.
  await page.tap('#mapBtn');
  await page.until(() => !document.querySelector('.mv').hidden);
  assert.equal(await page.eval(() => document.querySelectorAll('.mv-walk a').length), EV.stages.length);
  await page.tap('.mv [data-mv-close]');
  // A fresh open (as from the home screen, with a query) also comes from the cache.
  await page.goto(`${base}/${SLUG}/?source=homescreen`);
  await page.until(() => document.querySelectorAll('#grid .block').length > 0);
  await page.tap('#tabMine');
  await page.until(() => document.querySelector('.item[data-id="d1-nell"]'));
  await closePage(page);
});

test('AC-07 a new deploy switches in only when nobody is using the page, and keeps the picks', { skip: SKIP }, async () => {
  const root = site('update', 'e2e-v1');
  const srv = await serve({ root, port: 0 });
  const base = `http://127.0.0.1:${srv.port}`;
  try {
    const page = await open(`${base}/${SLUG}/`);
    await page.until(() => navigator.serviceWorker.controller !== null);
    await page.tap('#day2');
    await page.tap('.block[data-id="d2-milena"]');
    const consistent = () => ({ build: FP_EVENT.build, meta: document.querySelector('meta[name="fp-build"]').content });
    const swState = () => page.eval(`navigator.serviceWorker.getRegistration().then((r) => JSON.stringify({ installing: r.installing?.state, waiting: r.waiting?.state, active: r.active?.state, build: FP_EVENT.build, here: window.__stillHere }))`);

    // v2 is deployed. Opening the app again: the cached v1 page shows first (never v2 HTML with v1 files), v2
    // downloads, and since nothing was touched yet it takes over at once, quietly. The switch is the page
    // reloading itself once it has loaded and gone quiet: wait for that load.
    rebuild(root, 'e2e-v2');
    await page.reload();
    await page.waitFor('Page.loadEventFired', () => true, 15000).catch(async (e) => {
      throw new Error(`${e.message}: v2 never switched in\nservice worker: ${await swState()}`);
    });
    assert.deepEqual(await page.eval(consistent), { build: 'e2e-v2', meta: 'e2e-v2' });
    await sleep(1200);
    assert.doesNotMatch(await page.eval(() => document.getElementById('toast').textContent), /已更新/, 'no "updated" toast: it covered the walkthrough card');
    assert.deepEqual(await page.eval(`FP.snapshot().picks`), ['d2-milena']);

    // v3 is deployed while someone is using the page: it downloads but waits. (Tap first: an update found in the
    // first seconds after opening, untouched, is meant to switch in at once — the browser checks right after a load.)
    await page.tap('.block[data-id="d2-coldrain"]');
    rebuild(root, 'e2e-v3');
    await page.eval(`window.__stillHere = true; navigator.serviceWorker.getRegistration().then((r) => r.update())`);
    await page.until(async () => !!(await navigator.serviceWorker.getRegistration()).waiting, { ms: 15000 }).catch(async (e) => {
      throw new Error(`${e.message}\nservice worker: ${await swState()}`);
    });
    await sleep(800);
    assert.deepEqual(await page.eval(`[FP_EVENT.build, window.__stillHere]`), ['e2e-v2', true], 'no reload while in use');

    // The app goes to the background → v3 takes over; coming back shows v3 with the picks intact.
    const reloaded = page.waitFor('Page.loadEventFired', () => true, 15000);
    await page.eval(`window.__fpSetVis('hidden')`);
    await reloaded;
    await page.until(() => document.querySelectorAll('#grid .block').length > 0 && FP_EVENT.build === 'e2e-v3');
    assert.deepEqual(await page.eval(consistent), { build: 'e2e-v3', meta: 'e2e-v3' });
    assert.deepEqual((await page.eval(`FP.snapshot().picks`)).sort(), ['d2-coldrain', 'd2-milena']);
    assert.equal(await page.eval(`caches.keys().then((k) => k.filter((x) => x.startsWith('fp-vagabond2026-')).join())`), 'fp-vagabond2026-e2e-v3', 'old caches are removed');
    await closePage(page);
  } finally {
    await srv.close();
  }
});

// The lineup page is ready (its acts are drawn). LU_READY, defined further down, is the same.
const LU_READY_EARLY = () => document.querySelectorAll('.lu-tile').length > 0;
// A network that connects but never answers (a packed festival ground, a train): the site's port is taken over by a
// server that accepts and stays silent.
async function silentNetwork(port) {
  const socks = new Set();
  const s = net.createServer((c) => { socks.add(c); c.on('close', () => socks.delete(c)); });
  await new Promise((resolve, reject) => { s.once('error', reject); s.listen(port, '127.0.0.1', resolve); });
  return { close: () => new Promise((r) => { for (const c of socks) c.destroy(); s.close(() => r()); }) };
}
// How long opening the page takes to show it, from a blank tab (as when tapping the home screen icon).
async function timeToShow(page, url, shown, ms = 8000) {
  await page.goto('about:blank');
  const t0 = Date.now();
  page.send('Page.navigate', { url }).catch(() => { /* a navigation that never ends is the point: measured below */ });
  await page.until(shown, { ms, every: 50 });
  return Date.now() - t0;
}

test('reopening the planner on a network that never answers shows it at once, from the phone’s copy', { skip: SKIP }, async () => {
  const root = site('silent', 'e2e-silent');
  const srv = await serve({ root, port: 0 });
  servers.push(srv); // closed after the tests even if this one fails before going offline
  const base = `http://127.0.0.1:${srv.port}`;
  const page = await open(`${base}/${SLUG}/`);
  await page.until(() => navigator.serviceWorker.controller !== null);
  await page.until(async () => (await caches.keys()).includes('fp-vagabond2026-e2e-silent'));
  await page.tap('.block[data-id="d1-nell"]');
  await srv.close();
  const air = await silentNetwork(srv.port);
  try {
    const ms = await timeToShow(page, `${base}/${SLUG}/`, () => location.pathname === '/vagabond2026/' && document.querySelectorAll('#grid .block').length > 0);
    assert.ok(ms < 1500, `the planner took ${ms} ms to show`);
    assert.deepEqual(await page.eval(`[FP_EVENT.build, FP.snapshot().picks]`), ['e2e-silent', ['d1-nell']]);
  } finally {
    await air.close();
    await closePage(page);
  }
});

const UA = {
  iphone:['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 'iPhone'],
  // iOS 27's Safari: the OS part of the user agent stays at 18_7 (frozen since iOS 26); Version/ is the real one.
  iphone27: ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1', 'iPhone'],
  android: ['Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36', 'Linux armv8l'],
  instagram: ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0.0.0 (iPhone15,2; iOS 18_0; zh_TW; zh-Hant; scale=3.00; 1179x2556; 0)', 'iPhone'],
};
// The walkthrough as shown: title, text, how many dots, the buttons at the bottom.
const readOnboard = () => {
  const s = document.getElementById('sheet');
  const o = s.querySelector('.ob');
  if (s.hidden || !o) return null;
  return {
    title: o.querySelector('h2').textContent,
    text: o.querySelector('.ob-body').textContent.replace(/\s+/g, ' ').trim(),
    dots: s.querySelectorAll('.ob-dots i').length,
    buttons: [...s.querySelectorAll('.sheet-actions button')].map((b) => b.textContent),
  };
};
const onStep = (page, title) => page.until((t) => document.querySelector('#sheet:not([hidden]) .ob h2')?.textContent === t, { args: [title] });
const IOS_INSTALL = '先加主畫面再排！';
// The way out of the walkthrough: the line under the buttons, then 直接使用 on the question it opens.
const leaveCards = async (page) => {
  await page.tap('#sheet .ob-later');
  await page.until(() => document.querySelector('#sheet [data-step="leave"]'));
  await page.tap('#sheet [data-act="ob-done"]');
};
const PHONE_INSTALL = '加到主畫面，沒網路也能開';

test('?try (a lineup page’s 用〇〇試玩): a past festival to try — nothing faded, no add-to-home-screen card; without it, ended as before', { skip: SKIP }, async () => {
  const srv = await origin();
  const AFTER = '2026-11-20T12:00:00+08:00';
  const plain = await open(`${srv.base}/${SLUG}/`, { time: AFTER });
  const total = await plain.eval(`document.querySelectorAll('#grid .block').length`);
  assert.ok(total > 0);
  assert.equal(await plain.eval(`document.querySelectorAll('#grid .block.ended').length`), total, 'after the festival every set has ended');
  await closePage(plain);
  // A first visit (another origin: the plain visit above left this one's walkthrough done).
  const fresh = await origin();
  const page = await open(`${fresh.base}/${SLUG}/?try`, { time: AFTER, onboard: true, ua: UA.iphone });
  await onStep(page, '長按查看表演者資訊');
  assert.equal((await page.eval(readOnboard)).dots, 2, 'the walkthrough, without the add-to-home-screen card');
  assert.equal(await page.eval(`document.querySelectorAll('#grid .block.ended, #grid .block.playing, .nowline').length`), 0, 'nothing has ended yet');
  assert.equal(await page.eval('location.search'), '?try', 'kept for a reload');
  await closePage(page);
});

test('first visit on an iPhone: the 大港撞團 cards — long-press, 我的 and map, add to the home screen — then that last card alone', { skip: SKIP }, async () => {
  const srv = await origin();
  const url = `${srv.base}/${SLUG}/`;
  const page = await open(url, { onboard: true, ua: UA.iphone });
  await onStep(page, '長按查看表演者資訊');
  assert.deepEqual(await page.eval(() => [document.getElementById('coach'), document.getElementById('installHint')]), [null, null], 'the old one-line hints are gone');
  let s = await page.eval(readOnboard);
  assert.equal(s.dots, 3);
  assert.deepEqual(s.buttons, ['上一步', '下一步', '先不看，直接使用']);
  assert.equal(await page.eval(() => document.querySelector('#sheet [data-act="ob-back"]').disabled), true, 'nothing before the first card');
  // A tap beside the card does not end it. The line below the buttons asks first, and 繼續看 comes back to the same card.
  await page.eval(() => document.getElementById('scrim').click());
  assert.equal(await page.eval(() => document.getElementById('sheet').hidden), false);
  await page.tap('#sheet .ob-later');
  await onStep(page, '不看了嗎🥹');
  s = await page.eval(readOnboard);
  assert.match(s.text, /之後想看，在「我的」最下面點「再看一次教學」/);
  assert.deepEqual(s.buttons, ['直接使用', '繼續看']);
  await page.eval(() => document.getElementById('scrim').click());
  assert.equal(await page.eval(() => document.getElementById('sheet').hidden), false);
  await page.tap('#sheet [data-act="ob-stay"]');
  await onStep(page, '長按查看表演者資訊');
  const card = await page.eval(() => { const r = document.getElementById('sheet').getBoundingClientRect(); return { centred: Math.abs((r.top + r.bottom) / 2 - innerHeight / 2) < 4, cls: document.getElementById('sheet').className }; });
  assert.ok(card.centred && /ob-card/.test(card.cls), 'a card in the middle of the screen, as in 大港撞團');
  const mock = await page.eval(() => ({ pill: document.querySelector('#sheet .ob-mock .pill')?.textContent, time: document.querySelector('#sheet .ob-mock .lp-time')?.textContent, name: document.querySelector('#sheet .ob-mock .lp-name')?.textContent, seg: [...document.querySelectorAll('#sheet .ob-mock .emb-seg button')].map((b) => b.textContent) }));
  assert.deepEqual(mock, { pill: '小嘻門', time: '16:10 – 16:50', name: 'C.Holly', seg: [] }, 'the example card is C.Holly (event.json onboardExample), with her one player');
  // Her real player, but only once tapped: nothing from YouTube loads with the walkthrough itself.
  assert.equal(await page.eval(() => document.querySelector('#sheet iframe')), null, 'no player before a tap');
  await page.tap('#sheet [data-act="ob-play"]');
  await page.until(() => document.querySelector('#sheet .ob-embed iframe'));
  assert.match(await page.eval(() => document.querySelector('#sheet .ob-embed iframe').src), /youtube-nocookie\.com\/embed\/TErGiheo20k/, '〈三不娶〉, C.Holly’s official MV');
  assert.equal(await page.eval(() => document.querySelector('#sheet [data-act="ob-play"]')), null, 'the tap target gives way to the player');

  await page.tap('#sheet [data-act="ob-next"]');
  await onStep(page, '行程、時刻表與地圖');
  s = await page.eval(readOnboard);
  assert.deepEqual(s.buttons, ['上一步', '下一步', '先不看，直接使用']);
  for (const w of [/抽籤/, /地圖/, /複製備份連結/]) assert.match(s.text, w);

  await page.tap('#sheet [data-act="ob-next"]');
  await onStep(page, IOS_INSTALL);
  s = await page.eval(readOnboard);
  for (const w of [/分享/, /加入主畫面/, /離線/, /不蒐集/]) assert.match(s.text, w);
  assert.equal(await page.eval(() => document.querySelectorAll('#sheet .a2hs-step img').length), 5, "Safari's five steps as pictures");
  assert.deepEqual(s.buttons, ['上一步', '下一步', '先不加，直接使用']);
  assert.equal(s.dots, 0, 'only the dots of the pictures, not a second row');
  assert.equal(await page.eval(() => document.querySelectorAll('#sheet .ob a[href]').length), 0, 'no links on the card: nothing to leave the steps for');
  await page.tap('#sheet [data-act="ob-pic-back"]');
  await onStep(page, '行程、時刻表與地圖');
  await page.tap('#sheet [data-act="ob-next"]');
  await onStep(page, IOS_INSTALL);
  await leaveCards(page);
  await page.until(() => document.getElementById('sheet').hidden && document.getElementById('scrim').hidden);
  assert.equal(await page.eval(() => document.getElementById('sheet').className), 'sheet', 'back to an ordinary sheet for everything else');
  await closePage(page);

  // Not in the home screen yet: the next visit brings back the last card alone (the walkthrough was today's first).
  const again = await open(url, { onboard: true, ua: UA.iphone });
  await onStep(again, IOS_INSTALL);
  s = await again.eval(readOnboard);
  assert.equal(s.dots, 0, 'one card, no dots');
  assert.deepEqual(s.buttons, ['上一步', '下一步', '先不加，直接使用']);
  await closePage(again);
});

test('the add-to-Home-Screen steps are gone through with the big button; only the last one, or the quiet line below, closes the card', { skip: SKIP }, async () => {
  const srv = await origin();
  const page = await open(`${srv.base}/${SLUG}/`, { onboard: true, ua: UA.iphone, seed: { [`fp:${SLUG}:onboard`]: '1' } });
  const now = () => page.eval(() => ({
    pic: [...document.querySelectorAll('#sheet .a2hs-dots i')].findIndex((d) => d.classList.contains('on')) + 1,
    back: document.querySelector('[data-act="ob-pic-back"]')?.disabled === false,
    next: document.querySelector('[data-act="ob-pic-next"]')?.textContent,
    open: !document.getElementById('sheet').hidden,
  }));
  const at = (n) => page.until((k) => { const d = document.querySelectorAll('#sheet .a2hs-dots i'); return d[k - 1]?.classList.contains('on'); }, { args: [n] });
  const next = '#sheet [data-act="ob-pic-next"]';
  await onStep(page, IOS_INSTALL);
  assert.equal(await page.eval(() => getComputedStyle(document.getElementById('sheet')).touchAction), 'manipulation', 'two quick taps do not zoom the page on an iPhone');
  assert.deepEqual(await now(), { pic: 1, back: false, next: '下一步', open: true });
  const size = () => page.eval(() => ['ob-pic-back', 'ob-pic-next'].map((a) => { const r = document.querySelector(`[data-act="${a}"]`).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }));
  await page.until(() => document.getElementById('sheet').getAnimations().length === 0);
  const before = await size();
  await page.tap(next);
  await at(2);
  assert.deepEqual(await now(), { pic: 2, back: true, next: '下一步', open: true });
  assert.deepEqual(await size(), before, 'the buttons stay where they are');
  await page.tap('#sheet [data-act="ob-pic-back"]');
  await at(1);
  await sleep(700);
  // Tapped again and again in a hurry: it stops at the last picture instead of closing over it.
  await page.eval((q) => { for (let i = 0; i < 9; i += 1) document.querySelector(q).click(); }, next);
  await at(5);
  await sleep(700);
  assert.deepEqual(await now(), { pic: 5, back: true, next: '知道了', open: true });
  // The line below asks first, and 繼續看 comes back to the same picture.
  await page.tap('#sheet .ob-later');
  await onStep(page, '先不加到主畫面？');
  assert.match((await page.eval(readOnboard)).text, /選好的演出要用備份連結帶過去/);
  await page.tap('#sheet [data-act="ob-stay"]');
  await at(5);
  await page.until((q) => document.querySelector(q)?.textContent === '知道了', { args: [next] });
  // A swipe back renames the button as well.
  await page.eval(() => { document.querySelector('#sheet .a2hs-track').scrollLeft = 0; });
  await at(1);
  await page.until((q) => document.querySelector(q).textContent === '下一步', { args: [next] });
  await page.eval(() => { const tr = document.querySelector('#sheet .a2hs-track'); tr.scrollLeft = tr.scrollWidth; });
  await at(5);
  await page.tap(next);
  await page.until(() => document.getElementById('sheet').hidden);
  await closePage(page);
  // A phone on its side, under Safari's bars, with picks to bring along (the most words): the picture, its caption and
  // the buttons are all on the card without scrolling.
  const root = path.join(tmp, 'a2hs-wide');
  release2027(root, 'e2e-aw', 'aw');
  const edge = await edgeOf(root);
  const seed = { 'fp:megaport2027:onboard': '1', 'fp:megaport2027:onboard-tbc': '1', 'fp:megaport2027:picks': JSON.stringify({ v: 1, picks: ['act-the-hu'], prefs: [], t: 1, tbc: true }) };
  const wide = await open(edge.url, { onboard: true, ua: UA.iphone, width: 750, height: 272, seed });
  await onStep(wide, IOS_INSTALL);
  await wide.until(() => document.getElementById('sheet').getAnimations().length === 0);
  const fit = await wide.eval(() => {
    const c = document.getElementById('sheet').getBoundingClientRect();
    return ['#sheet h2', '#sheet .a2hs-step img', '#sheet .a2hs-step figcaption', '#sheet .a2hs-dots', '[data-act="ob-pic-next"]', '.ob-later'].filter((q) => { const r = document.querySelector(q).getBoundingClientRect(); return r.top < c.top || r.bottom > c.bottom || !r.height; });
  });
  assert.deepEqual(fit, []);
  assert.match(await wide.eval(() => document.querySelector('#sheet .ob').innerText), /複製備份連結/);
  await closePage(wide);
  // The cards before it: the buttons are in sight there too.
  const first = await open(edge.url.replace('127.0.0.1', 'localhost'), { onboard: true, ua: UA.iphone, width: 750, height: 272 });
  await onStep(first, '先玩玩看怎麼排');
  await first.until(() => document.getElementById('sheet').getAnimations().length === 0);
  const inSight = () => first.eval(() => { const c = document.getElementById('sheet').getBoundingClientRect(); const r = document.querySelector('#sheet .primary').getBoundingClientRect(); return r.top > c.top && r.bottom <= c.bottom; });
  assert.ok(await inSight());
  await first.tap('#sheet .primary');
  await onStep(first, '長按查看表演者資訊');
  assert.ok(await inSight());
  // A second tap in the same place, once the last card is there, lands on 上一步 or 下一步: it does not close the card.
  const spot = await first.eval(() => { const r = document.querySelector('#sheet .primary').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await first.tap('#sheet .primary');
  await onStep(first, IOS_INSTALL);
  await first.until(() => document.querySelector('#sheet .ob').getAnimations().length === 0);
  assert.match(await first.eval((x, y) => document.elementFromPoint(x, y)?.dataset.act || '', ...spot), /^ob-pic-(next|back)$/);
  await closePage(first);
  await edge.close();
});

test('Safari on iOS 27: no ⋯ next to the address, so the steps start from pressing and holding it, with iOS 27 pictures', { skip: SKIP }, async () => {
  for (const [where, at, ready, opener] of [
    ['planner', `/${SLUG}/`, undefined, null],
    ['lineup page', '/megaport2027/', LU_READY_EARLY, '.lu-tile[data-i="0"] .lu-want'],
  ]) {
    const srv = await origin();
    const page = await open(`${srv.base}${at}`, { onboard: true, ua: UA.iphone27, seed: { [`fp:${SLUG}:onboard`]: '1' }, ...(ready ? { ready } : {}) });
    const box = opener ? '#lpCard' : '#sheet';
    if (opener) { await page.tap(opener); await page.until(() => !document.getElementById('lpCard').hidden); } else await onStep(page, IOS_INSTALL);
    const g = await page.eval((b) => ({
      src: [...document.querySelectorAll(`${b} .a2hs-step img`)].map((i) => i.getAttribute('src')),
      say: [...document.querySelectorAll(`${b} .a2hs-step figcaption`)].map((f) => f.textContent),
      old: !!document.querySelector(`${b} .a2hs-old`),
    }), box);
    assert.deepEqual(g, {
      src: [1, 2, 3, 4, 5].map((i) => `a2hs/step${i}.webp`),
      say: ['1長按網址', '2點「分享」', '3點「檢視較多」', '4點「加入主畫面」', '5點「加入」（網頁 App 保持開著）'],
      old: false,
    }, where);
    await closePage(page);
  }
});

test("Safari on an iPhone: the five steps as pictures; the card comes back up to three times a day, also on returning after half an hour", { skip: SKIP }, async () => {
  const srv = await origin();
  const url = `${srv.base}/${SLUG}/`;
  const opts = { onboard: true, ua: UA.iphone, seed: { [`fp:${SLUG}:onboard`]: '1' } };
  const page = await open(url, opts);
  await onStep(page, IOS_INSTALL);
  await page.until(() => [...document.querySelectorAll('#sheet .a2hs-step img')].every((i) => i.complete && i.naturalWidth > 0));
  const g = await page.eval(() => ({
    src: [...document.querySelectorAll('#sheet .a2hs-step img')].map((i) => i.getAttribute('src')),
    say: [...document.querySelectorAll('#sheet .a2hs-step figcaption')].map((f) => f.textContent),
    dots: [...document.querySelectorAll('#sheet .a2hs-dots i')].map((d) => d.classList.contains('on')),
  }));
  // Before iOS 27 (this one says Version/18.0): Share is under ⋯ on the right of the address bar, and the line below
  // says where it is on even older iOS.
  assert.deepEqual(g.src, [1, 2, 3, 4, 5].map((i) => `a2hs/step${i}-ios26.webp`));
  assert.deepEqual(g.say, ['1點網址列右邊的「⋯」', '2點「分享」', '3點「檢視較多」', '4點「加入主畫面」', '5點「加入」（網頁 App 保持開著）']);
  assert.equal(await page.eval(`!!document.querySelector('#sheet .a2hs-old')`), true);
  assert.deepEqual(g.dots, [true, false, false, false, false]);
  // A tap on the picture goes to the next one; the dots follow.
  await page.tap('#sheet .a2hs-step img');
  await page.until(() => document.querySelectorAll('#sheet .a2hs-dots i')[1].classList.contains('on'));
  await leaveCards(page);
  await page.until(() => document.getElementById('sheet').hidden);
  assert.equal(JSON.parse(await page.eval(() => localStorage.getItem('fp:vagabond2026:install-hint'))).n, 1);
  // Safari keeps the page open: coming back after half an hour away brings it up again.
  await page.eval(() => { window.__fpSetVis('hidden'); const now = Date.now(); Date.now = () => now + 31 * 60 * 1000; window.__fpSetVis('visible'); });
  await onStep(page, IOS_INSTALL);
  await leaveCards(page);
  await page.until(() => document.getElementById('sheet').hidden);
  // A few minutes away is not enough.
  await page.eval(() => { window.__fpSetVis('hidden'); window.__fpSetVis('visible'); });
  await sleep(300);
  assert.equal(await page.eval(() => document.getElementById('sheet').hidden), true);
  await closePage(page);
  const third = await open(url, opts);
  await onStep(third, IOS_INSTALL);
  await leaveCards(third);
  await third.until(() => document.getElementById('sheet').hidden);
  await closePage(third);
  const fourth = await open(url, opts);
  await sleep(300);
  assert.equal(await fourth.eval(() => document.getElementById('sheet').hidden), true, 'three a day, then not again today');
  await closePage(fourth);
  // Chrome on an iPhone: the words, without Safari's pictures.
  const other = await origin();
  const crios = await open(`${other.base}/${SLUG}/`, { ...opts, ua: ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.0.0 Mobile/15E148 Safari/604.1', 'iPhone'] });
  await onStep(crios, IOS_INSTALL);
  assert.equal(await crios.eval(() => document.querySelectorAll('#sheet .a2hs-step').length), 0);
  assert.match((await crios.eval(readOnboard)).text, /「分享」→「加入主畫面」/);
  await closePage(crios);
});

test('先不看，直接使用 closes it; the add-to-home-screen card comes back; where the browser offers it, one tap installs', { skip: SKIP }, async () => {
  const srv = await origin();
  const url = `${srv.base}/${SLUG}/`;
  const first = await open(url, { onboard: true, ua: UA.android });
  await onStep(first, '長按查看表演者資訊');
  await leaveCards(first);
  await first.until(() => document.getElementById('sheet').hidden);
  await closePage(first);
  const page = await open(url, { onboard: true, ua: UA.android });
  await onStep(page, PHONE_INSTALL);
  let s = await page.eval(readOnboard);
  assert.equal(s.dots, 0, 'only the card that was skipped past');
  assert.deepEqual(s.buttons, ['👌']);
  for (const w of [/⋮/, /加到主畫面/, /離線/]) assert.match(s.text, w);
  // Chrome offers its own install prompt (beforeinstallprompt): the card turns into an install button.
  await page.eval(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    e.__fake = true;
    e.prompt = () => { window.__prompted = true; return Promise.resolve(); };
    e.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
    window.dispatchEvent(e);
  });
  await page.until(() => !!document.querySelector('#sheet [data-act="ob-install"]'));
  s = await page.eval(readOnboard);
  assert.deepEqual(s.buttons, ['安裝', '先不加，直接使用']);
  await page.tap('#sheet [data-act="ob-install"]');
  await page.until(() => document.getElementById('sheet').hidden);
  assert.equal(await page.eval('window.__prompted'), true);
  await page.until(() => /安裝/.test(document.getElementById('toast').textContent));
  await closePage(page);
});

test('people who already use it see only the add-to-home-screen card; inside Instagram it says to open a browser first', { skip: SKIP }, async () => {
  const srv = await origin();
  const url = `${srv.base}/${SLUG}/`;
  const page = await open(url, { onboard: true, ua: UA.instagram, seed: { [`fp:${SLUG}:hint-seen`]: '1' } });
  await onStep(page, IOS_INSTALL);
  const s = await page.eval(readOnboard);
  assert.equal(s.dots, 0, 'one card, no dots');
  assert.deepEqual(s.buttons, ['👌']);
  for (const w of [/App 裡的瀏覽器/, /Safari 或 Chrome/]) assert.match(s.text, w);
  assert.ok(await page.eval(() => !!document.querySelector('#sheet .ob-body [data-act="ob-copy"]')), 'a button to copy the address');
  // Closing it any way (here: tapping outside) counts as seen.
  await page.eval(() => document.getElementById('scrim').click());
  await page.until(() => document.getElementById('sheet').hidden);
  assert.equal(JSON.parse(await page.eval(() => localStorage.getItem('fp:vagabond2026:install-hint'))).n, 1, 'counted as one of today’s three');
  await closePage(page);
});

test('from the home screen and in the Claude artifact: the two how-to cards, no install card; a link to one show opens on the show', { skip: SKIP }, async () => {
  for (const [path, opts] of [[`/${SLUG}/`, { ua: UA.iphone, standalone: true }], ['/art/', {}]]) {
    const srv = await origin();
    const page = await open(`${srv.base}${path}`, { onboard: true, ...opts });
    await onStep(page, '長按查看表演者資訊');
    assert.equal((await page.eval(readOnboard)).dots, 2, path);
    await page.tap('#sheet [data-act="ob-next"]');
    await onStep(page, '行程、時刻表與地圖');
    const s = await page.eval(readOnboard);
    assert.deepEqual(s.buttons, ['上一步', '開始使用'], path);
    assert.doesNotMatch(s.text, /主畫面/, path);
    await page.tap('#sheet [data-act="ob-done"]');
    await page.until(() => document.getElementById('sheet').hidden);
    await closePage(page);
  }
  const srv = await origin();
  const page = await open(`${srv.base}/${SLUG}/#show-${schedule[0].id}`, { onboard: true, ua: UA.iphone });
  await sleep(300);
  assert.equal(await page.eval(() => document.getElementById('sheet').hidden), true, 'arriving from an artist page: no walkthrough over the show');
  await closePage(page);
});

test('the map button: a map of our own with a hotspot per stage (what is next, walking directions), then the other pictures', { skip: SKIP }, async () => {
  const srv = await pictureOrigin();
  const page = await open(`${srv.base}/${SLUG}/`, { time: '2026-11-07T15:00:00+08:00' });
  const look = () => {
    const ov = document.querySelector('.mv');
    const img = document.getElementById('mvImg');
    return {
      open: !ov.hidden,
      tabs: [...ov.querySelectorAll('[data-mv]')].map((b) => `${b.textContent}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`),
      img: img.getAttribute('src'),
      loaded: img.complete && img.naturalWidth,
      spots: [...document.querySelectorAll('[data-spot]')].map((b) => b.dataset.spot).sort(),
      waiting: !!document.querySelector('.mv-wait, #mvWait'),
    };
  };
  await page.tap('#mapBtn');
  await page.until(() => { const i = document.getElementById('mvImg'); return i.complete && i.naturalWidth > 0 && document.getElementById('mvPan').offsetWidth > 0; });
  assert.deepEqual(await page.eval(look), {
    open: true, tabs: ['場地圖*', 'DAY 1', 'DAY 2'], img: 'img/test_map.png', loaded: 1400,
    spots: EV.stages.map((s) => s.id).sort(), waiting: false,
  }, 'opens on the map, every stage tappable, no waiting note');
  // Festival day, 15:00: 鯤鯓 shows what is on and next there, and directions to the stage.
  await page.tap('[data-spot="K"]');
  await page.until(() => !document.getElementById('mvPop').hidden);
  const pop = await page.eval(() => ({ text: document.getElementById('mvPop').innerText, go: document.querySelector('.mv-go')?.getAttribute('href') || '' }));
  assert.match(pop.text, /鯤鯓/);
  assert.match(pop.text, /接下來/);
  assert.match(pop.text, /Been Stellar/, 'still playing at 15:00');
  assert.match(pop.go, /22\.99494,120\.14588/);
  // The timetables are plain images, no hotspots.
  await page.tap('.mv [data-mv="2"]');
  await page.until(() => document.getElementById('mvImg').getAttribute('src') === 'img/test_day_2.png');
  assert.equal(await page.eval(`document.querySelectorAll('[data-spot]').length`), 0);
  await page.tap('.mv [data-mv-close]');
  await page.until(() => document.querySelector('.mv').hidden);
  await closePage(page);
});

test('the map viewer fits its picture again when the phone turns', { skip: SKIP }, async () => {
  const srv = await pictureOrigin();
  const page = await open(`${srv.base}/${SLUG}/`, { width: 402, height: 874 });
  await page.eval(() => window.FP_MAP.open());
  await page.until(() => { const i = document.getElementById('mvImg'); return i.complete && i.naturalWidth > 0; });
  await page.send('Emulation.setDeviceMetricsOverride', { width: 874, height: 402, deviceScaleFactor: 3, mobile: true });
  await page.until(() => {
    const pic = document.getElementById('mvPan').getBoundingClientRect();
    const bar = document.querySelector('.mv-bar').getBoundingClientRect();
    return innerWidth === 874 && pic.top >= 0 && pic.bottom <= bar.top && Math.abs((pic.left + pic.right) / 2 - 437) < 1;
  });
  await closePage(page);
  await srv.close();
});

test('vagabond: the i button opens links to the official pages and directions to every stage; no official picture on our site', { skip: SKIP }, async () => {
  for (const [width, height, lang] of [[393, 852, 'zh'], [320, 568, 'zh'], [320, 568, 'en'], [852, 393, 'zh']]) {
    const at = `${width}×${height} ${lang}`;
    const srv = await origin();
    const page = await open(`${srv.base}/${SLUG}/`, { width, height, seed: { [`fp:${SLUG}:lang`]: lang } });
    assert.deepEqual(await page.eval(() => { const b = document.getElementById('mapBtn'); return [b.getAttribute('aria-label'), !!b.querySelector('svg circle')]; }), [lang === 'en' ? 'Venue and official info' : '場地和官方資訊', true], at);
    await page.tap('#mapBtn');
    const r = await page.eval(() => {
      const box = document.querySelector('.mv-wait-in');
      const seen = (e) => { e.scrollIntoView({ block: 'nearest' }); const a = e.getBoundingClientRect(); const done = document.querySelector('.mv-done').getBoundingClientRect(); return a.left >= 0 && a.right <= innerWidth && a.top >= 0 && a.bottom <= done.top; };
      return {
        links: [...box.querySelectorAll('.mv-links a')].map((a) => a.href),
        walk: [...box.querySelectorAll('.mv-walk a')].map((a) => a.querySelector('b').textContent),
        go: box.querySelector('.mv-walk a').href,
        wide: box.scrollWidth <= box.clientWidth,
        clipped: [...box.querySelectorAll('h2, .pill-btn, .mv-walk b, .mv-walk span')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent),
        reach: [...box.querySelectorAll('h2, .mv-links a, .mv-walk a')].every(seen),
        pictures: document.querySelectorAll('.mv img').length,
      };
    });
    assert.deepEqual(r.links, ['https://www.vagabondfest.com/pages/map', 'https://www.vagabondfest.com/pages/timetable', 'https://www.vagabondfest.com/pages/qa'], at);
    assert.deepEqual(r.walk, EV.stages.map((x) => (lang === 'en' ? x.en : x.name)), at);
    assert.match(r.go, /22\.99494,120\.14588/, at);
    assert.deepEqual([r.wide, r.clipped, r.reach, r.pictures], [true, [], true, 0], at);
    await page.tap('.mv [data-mv-close]');
    await page.until(() => document.querySelector('.mv').hidden);
    await closePage(page);
  }
});

test('the organizer\'s pictures load from their own address when the map is opened, stay on the phone, and open with their site and the network gone', { skip: SKIP }, async () => {
  const { asked, close, at } = await pictureServer();
  const root = path.join(tmp, 'theirs');
  theirSite(root, 'e2e-theirs-1', at, ['map', 'day1']);
  assert.ok(!fs.existsSync(path.join(root, MP, 'img')), 'no copy on our site');
  assert.ok(!fs.readFileSync(path.join(`${root}-art`, MP, 'index.html'), 'utf8').includes(at), 'the single file does not load them');
  const srv = await serve({ root, port: 0 });
  const page = await open(`http://127.0.0.1:${srv.port}/${MP}/`, { width: 393, height: 852 });
  await page.until(() => navigator.serviceWorker.controller !== null);
  assert.equal(asked.length, 0, 'nothing asked of the other site before the map is opened');
  assert.equal(await page.eval(() => caches.has('official-megaport2026')), false, 'nor kept');
  const shown = (n) => `(() => { const i = document.getElementById('mvImg'); return i.src === '${at}/${n}.png' && i.complete && i.naturalWidth > 0 && document.getElementById('mvPan').style.visibility === '' && document.getElementById('mvLoad').hidden; })()`;
  const kept = () => page.eval(async () => (await caches.has('official-megaport2026') ? (await (await caches.open('official-megaport2026')).keys()).map((r) => new URL(r.url).pathname) : []));
  await page.tap('#mapBtn');
  await page.until(shown('map'));
  assert.ok((await page.eval(`document.querySelectorAll('[data-spot]').length`)) > 0);
  // Opening the map keeps every picture, the ones not looked at too. It is said for a moment, the picture does not move
  // for it, and there is nothing to press.
  const words = () => page.eval(() => { const k = document.getElementById('mvKept'); return getComputedStyle(k).visibility === 'visible' ? k.textContent : ''; });
  const place = () => page.eval(() => { const r = document.getElementById('mvPan').getBoundingClientRect(); return [r.top, r.width]; });
  await page.until(() => document.getElementById('mvKept').textContent === '已存到手機，沒網路也能看');
  const before = await place();
  assert.equal(await words(), '已存到手機，沒網路也能看');
  assert.deepEqual(await kept(), ['/map.png', '/day1.png']);
  await page.until(() => getComputedStyle(document.getElementById('mvKept')).visibility === 'hidden');
  assert.deepEqual(await place(), before);
  // Opened again: they are kept, so not a word.
  await page.tap('.mv [data-mv-close]');
  await page.eval(() => { window.__said = 0; new MutationObserver(() => { window.__said++; }).observe(document.getElementById('mvKept'), { attributes: true, childList: true }); });
  await page.tap('#mapBtn');
  await page.until(shown('map'));
  await sleep(500);
  assert.equal(await page.eval('window.__said'), 0);
  assert.ok(asked.every(([, ref]) => !ref), 'the other site is not told which page asks');
  // Their site is gone: what was kept still opens, also after a reload.
  await close();
  await srv.close();
  await page.reload();
  await page.until(() => document.querySelectorAll('#grid .block').length > 0);
  await page.tap('#mapBtn');
  await page.until(shown('map'));
  await page.tap('.mv [data-mv="1"]');
  await page.until(shown('day1'));
  // Gone from the phone (its owner cleared the site's data): opening the map tries again, and says when it did not work.
  await page.eval(() => caches.delete('official-megaport2026'));
  await page.tap('.mv [data-mv-close]');
  await page.eval(() => document.getElementById('mapBtn').click());
  await page.until(() => document.getElementById('mvKept').textContent === '還沒存到手機，下次打開地圖會再試');
  assert.deepEqual(await kept(), []);
  await page.tap('.mv [data-mv="0"]');
  await page.until(() => !document.getElementById('mvOff').hidden);
  assert.deepEqual(await page.eval(() => [document.getElementById('mvStage').hidden, document.querySelector('#mvOff .mv-links a').href, document.querySelectorAll('#mvOff .mv-walk a').length]), [true, 'https://megaportfest.com/map/', 11]);
  await closePage(page);
});

test('a kept picture outlives a new version of the site, and goes once venue.json no longer lists it', { skip: SKIP }, async () => {
  const { at } = await pictureServer();
  const root = path.join(tmp, 'theirs-new');
  theirSite(root, 'e2e-new-1', at, ['a', 'b']);
  const srv = await serve({ root, port: 0 });
  const page = await open(`http://127.0.0.1:${srv.port}/${MP}/`);
  await page.until(() => navigator.serviceWorker.controller !== null);
  await page.tap('#mapBtn');
  await page.until(() => document.getElementById('mvKept').textContent === '已存到手機，沒網路也能看');
  theirSite(root, 'e2e-new-2', at, ['b', 'c']);
  await page.eval(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
  await page.until(async () => !!(await navigator.serviceWorker.getRegistration()).waiting);
  await page.eval(async () => (await navigator.serviceWorker.getRegistration()).waiting.postMessage({ type: 'SKIP_WAITING' }));
  await page.until(async () => (await caches.keys()).sort().join() === 'fp-megaport2026-e2e-new-2,official-megaport2026');
  await page.until(async () => (await (await caches.open('official-megaport2026')).keys()).length === 1);
  assert.deepEqual(await page.eval(async () => (await (await caches.open('official-megaport2026')).keys()).map((r) => new URL(r.url).pathname)), ['/b.png']);
  await closePage(page);
  await srv.close();
});

test('pictures sit in the middle of the free space; zoomed in they fill the screen under floating tabs, and a drag stops with both edges in view', { skip: SKIP }, async () => {
  const srv = await pictureOrigin();
  const page = await open(`${srv.base}/${SLUG}/`, { width: 402, height: 874 });
  // A phone's status bar: headless Chrome has no safe area, so give the stage the padding an iPhone would.
  const BAR = 62;
  await page.eval((bar) => { const st = document.createElement('style'); st.textContent = `.mv-stage { padding-top: ${bar}px !important; }`; document.head.append(st); }, BAR);
  const gaps = (bar) => page.eval((b) => {
    const pan = document.getElementById('mvPan').getBoundingClientRect();
    const next = document.querySelector('.mv-bar').getBoundingClientRect();
    return { above: pan.top - b, below: next.top - pan.bottom };
  }, bar);
  const check = async (name) => {
    const g = await gaps(BAR);
    assert.ok(g.above > 20, `${name}: clear of the status bar (${g.above})`);
    assert.ok(Math.abs(g.above - g.below) <= 1, `${name}: as much room above as below (${g.above} vs ${g.below})`);
  };
  const ready = (name) => `(() => { const i = document.getElementById('mvImg'); return i.getAttribute('src') === 'img/test_${name}.png' && i.complete && i.naturalWidth > 0; })()`;
  await page.tap('#mapBtn');
  await page.until(ready('map'));
  await check('map');
  await page.tap('.mv [data-mv="1"]');
  await page.until(ready('day_1'));
  await check('day 1');
  // Zoom in with a double tap: the picture runs under the status bar and past the bottom, the tabs float on it.
  await page.tap('#mvStage');
  await page.tap('#mvStage');
  await page.until(() => document.getElementById('mvPan').getBoundingClientRect().width > 800);
  await sleep(300);
  const zoomed = await page.eval(() => {
    const pan = document.getElementById('mvPan').getBoundingClientRect();
    const bar = document.querySelector('.mv-bar .tabbar').getBoundingClientRect();
    return { top: pan.top, bottom: pan.bottom, height: innerHeight, tab: !!document.elementFromPoint(bar.left + bar.width / 2, bar.top + bar.height / 2).closest('.mv-bar') };
  });
  assert.ok(zoomed.top < 0 && zoomed.bottom > zoomed.height, `zoomed picture fills the screen: ${zoomed.top}–${zoomed.bottom}`);
  assert.equal(zoomed.tab, true, 'the tabs stay on top of the picture, tappable');
  // Labels stay readable over a bright picture: every floating bar has the page's colour behind it.
  const tints = await page.eval(() => [...document.querySelectorAll('.mv-bar .tabbar, .mv-done')].map((e) => Number(/\/\s*([\d.]+)\)$/.exec(getComputedStyle(e).backgroundColor)?.[1] ?? 1)));
  assert.ok(tints.length === 2 && tints.every((a) => a >= 0.6), `bar tints ${tints}`);
  const drag = async (from, to) => {
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 200, y: from, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 4; i++) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 200, y: from + ((to - from) * i) / 4, button: 'left', buttons: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 200, y: to, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(100);
  };
  // Dragged all the way down, the picture's top stops below the status bar; all the way up, its bottom stops above the tabs.
  for (let i = 0; i < 4; i++) await drag(120, 620);
  const atTop = await gaps(BAR);
  assert.ok(atTop.above >= 0 && atTop.above <= 12, `top edge in view, below the status bar (${atTop.above})`);
  for (let i = 0; i < 4; i++) await drag(620, 120);
  const atEnd = await gaps(BAR);
  assert.ok(atEnd.below >= 0 && atEnd.below <= 12, `bottom edge in view, above the tabs (${atEnd.below})`);
  await closePage(page);
});

test('浪人祭 in English: official stage and act names and talk titles, and the bottom tabs fit at 390 and 320 px', { skip: SKIP }, async () => {
  // An English-language browser (like the one search engines render with) still gets the Chinese page until EN is picked.
  {
    const srv = await origin();
    const page = await chrome.newPage({ locale: 'en-US' });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `${SEEN} Object.defineProperty(Navigator.prototype, 'language', { get: () => 'en-US', configurable: true });` });
    await page.goto(`${srv.base}/${SLUG}/`);
    await page.until(() => document.querySelectorAll('#grid .block').length > 0);
    assert.deepEqual(await page.eval(() => [document.documentElement.lang, document.getElementById('langBtn').textContent, document.querySelector('#grid .sh b').textContent]), ['zh-Hant-TW', 'EN', '鯤鯓']);
    await page.tap('#langBtn');
    await page.until(() => document.documentElement.lang === 'en' && document.querySelectorAll('#grid .block').length > 0);
    assert.equal(await page.eval(() => document.querySelector('#grid .sh b').textContent), 'Kun Shen Stage', 'EN switches and is remembered');
    await closePage(page);
  }
  for (const width of [390, 320]) {
    const srv = await origin();
    const page = await open(`${srv.base}/${SLUG}/`, { width, seed: { [`fp:${SLUG}:lang`]: 'en' } });
    await page.eval('document.fonts.ready');
    const s = await page.eval(() => ({
      lang: document.documentElement.lang,
      toggle: document.getElementById('langBtn')?.textContent,
      stages: [...document.querySelectorAll('#grid .sh b')].map((b) => b.textContent),
      sorry: document.querySelector('.block[data-id="d1-sorry-youth"] .nm')?.textContent,
      talk: document.querySelector('.block[data-id="d1-xiaoweiba-talk"]')?.textContent.replace(/\s+/g, ' ').trim(),
      cjk: [...document.querySelectorAll('#grid .block .nm, #grid .block .nt, #grid .sh')].map((e) => e.textContent).filter((t) => /[㐀-鿿ぁ-ヿ]/.test(t)),
      // the dock's tabs (the map's tab bar is there too, hidden)
      tabs: [...document.querySelectorAll('.tabbar .tab')].filter((t) => t.offsetParent).map((t) => { const r = t.getBoundingClientRect(); return { l: r.left, r: r.right, text: [...t.children].map((c) => { const q = c.getBoundingClientRect(); return { l: q.left, r: q.right, t: c.textContent }; }) }; }),
    }));
    assert.equal(s.lang, 'en', `${width}`);
    assert.equal(s.toggle, '中');
    assert.deepEqual(s.stages, ['Kun Shen Stage', 'Jian Shih Stage', 'Jin Ho Ting Stage', 'Xiao Si Men Stage', 'Fong Shih Stage', 'Ronin Cram School', 'Red Bull LUKA']);
    assert.equal(s.sorry, 'Sorry Youth ft. MING YU HSIEH');
    assert.match(s.talk, /Tiest ft\. Yitsen/);
    assert.match(s.talk, /Is it difficult to perform at a festival\?/);
    assert.deepEqual(s.cjk, [], `${width}: no Chinese left on day 1 of the English timetable`);
    for (const [i, t] of s.tabs.entries()) {
      for (const c of t.text) assert.ok(c.l >= t.l - 0.5 && c.r <= t.r + 0.5, `${width}: 「${c.t}」 stays inside its tab (${Math.round(c.l)}–${Math.round(c.r)} vs ${Math.round(t.l)}–${Math.round(t.r)})`);
      if (i) assert.ok(t.l >= s.tabs[i - 1].r - 0.5, `${width}: tab ${i} does not overlap the one before`);
    }
    await closePage(page);
  }
});

test('a Thai word stays whole on the timetable and breaks from the digits after it', { skip: SKIP }, async () => {
  for (const width of [430, 402, 375, 320]) {
    const srv = await origin();
    const page = await open(`${srv.base}/${SLUG}/`, { width });
    await page.eval('document.fonts.ready');
    await page.tap('#day2');
    await page.until(() => document.querySelector('.block[data-id="d2-pa-om-99999"]'));
    const r = await page.eval(() => {
      const nm = document.querySelector('.block[data-id="d2-pa-om-99999"] .nm');
      const box = nm.closest('.block').getBoundingClientRect();
      const lines = (from, to) => { const g = document.createRange(); const t = [...nm.childNodes].flatMap((n) => (n.nodeType === 3 ? [n] : [...n.childNodes])).find((n) => n.nodeType === 3 && n.textContent.includes(from)); g.setStart(t, t.textContent.indexOf(from)); g.setEnd(t, t.textContent.indexOf(from) + to); return g.getBoundingClientRect(); };
      const thai = lines('ผ้าอ้อม', 'ผ้าอ้อม'.length);
      const num = lines('99999', 5);
      return { text: nm.textContent, thaiH: thai.height, numH: num.height, below: num.top >= thai.bottom - 2, inside: thai.left >= box.left - 0.5 && thai.right <= box.right + 0.5 };
    });
    assert.equal(r.text, 'ผ้าอ้อม99999', `${width}: the name reads the same`);
    assert.ok(r.thaiH < r.numH * 1.8, `${width}: ผ้าอ้อม on one line (${r.thaiH} vs ${r.numH})`);
    assert.equal(r.below, true, `${width}: 99999 on the next line`);
    assert.equal(r.inside, true, `${width}: inside its block`);
    await closePage(page);
  }
});

test('the bottom bar stands no taller in English than in Chinese, on every phone width', { skip: SKIP }, async () => {
  for (const width of [430, 402, 390, 375, 320]) {
    const tall = {};
    for (const lang of ['zh', 'en']) {
      const srv = await origin();
      const page = await open(`${srv.base}/${SLUG}/`, { width, seed: { [`fp:${SLUG}:lang`]: lang } });
      await page.eval('document.fonts.ready');
      tall[lang] = await page.eval(() => document.querySelector('.dock .tabbar').getBoundingClientRect().height);
      await closePage(page);
    }
    assert.ok(tall.en <= tall.zh + 0.5, `${width}: English ${tall.en} vs Chinese ${tall.zh}`);
  }
});

test('the walkthrough speaks English when the page does', { skip: SKIP }, async () => {
  const srv = await origin();
  const page = await open(`${srv.base}/${SLUG}/`, { onboard: true, ua: UA.iphone, seed: { [`fp:${SLUG}:lang`]: 'en' } });
  await onStep(page, 'Press and hold for artist info');
  assert.deepEqual((await page.eval(readOnboard)).buttons, ['Back', 'Next', 'Skip this, start using it']);
  for (const title of ['Schedule, timetable and map', 'Add to Home Screen first!']) {
    await page.tap('#sheet [data-act="ob-next"]');
    await onStep(page, title);
  }
  const s = await page.eval(readOnboard);
  assert.deepEqual(s.buttons, ['Back', 'Next', 'Not now, just use it here']);
  assert.match(s.text, /Add to Home Screen/);
  assert.doesNotMatch(s.text, /[一-鿿]/, 'no Chinese left in the English walkthrough');
  await closePage(page);
});

test('the built single-file artifact runs on its own, without service worker or install hint', { skip: SKIP }, async () => {
  const page = await open(`${main.base}/art/`);
  const s = await page.eval(() => ({
    mode: FP_EVENT.mode, blocks: document.querySelectorAll('#grid .block').length,
    hint: document.getElementById('installHint'), sw: !!navigator.serviceWorker.controller,
  }));
  assert.deepEqual(s, { mode: 'artifact', blocks: schedule.filter((x) => x.day === 1).length, hint: null, sw: false });
  await page.tap('#tabMine');
  await page.until(() => document.getElementById('syncNote'));
  assert.match(await page.eval(`document.getElementById('syncNote').textContent`), /存在這個瀏覽器裡/);
  await closePage(page);
});

test('iPhone layout: glass header under the status bar, floating tab bar, content to the bottom, no scrollbars, edge fade', { skip: SKIP }, async () => {
  const main = await origin();
  const IPHONE = { top: 59, bottom: 34 };
  const html = await (await fetch(`${main.base}/${SLUG}/`)).text();
  assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">/);

  const layout = () => {
    const css = (el, pseudo) => getComputedStyle(el, pseudo);
    const top = document.querySelector('.top');
    const tr = top.getBoundingClientRect();
    const bar = document.querySelector('.tabbar');
    const br = bar.getBoundingClientRect();
    const board = document.getElementById('board').getBoundingClientRect();
    return {
      rootPad: [css(document.documentElement).paddingTop, css(document.documentElement).paddingBottom],
      header: { top: Math.round(tr.top), left: Math.round(tr.left), right: Math.round(tr.right), radius: parseFloat(css(top).borderBottomLeftRadius), sticky: css(top).position === 'sticky', pageColour: css(top).backgroundColor === css(document.body).backgroundColor },
      wordmarkTop: Math.round(document.querySelector('.wordmark').getBoundingClientRect().top),
      wordmarkShadow: css(document.querySelector('.wordmark')).textShadow,
      strip: css(document.body, '::before').content,
      bar: { top: Math.round(br.top), bottom: Math.round(br.bottom), left: Math.round(br.left), right: Math.round(br.right), radius: parseFloat(css(bar).borderTopLeftRadius), blur: /blur/.test(css(bar).backdropFilter || css(bar).webkitBackdropFilter) },
      boardBottom: Math.round(board.bottom),
      seam: Math.round(board.top - tr.bottom),
      sameColour: css(top).backgroundColor === css(document.querySelector('.sh')).backgroundColor,
      scrollbars: ['.board', '.mine', '.sp-res', '.sheet', '.lp-card'].map((sel) => css(document.querySelector(sel)).scrollbarWidth),
      w: innerWidth, h: innerHeight,
    };
  };

  const dark = await open(`${main.base}/${SLUG}/`, { safeArea: IPHONE, theme: 'dark' });
  const d = await dark.eval(layout);
  assert.deepEqual(d.rootPad, ['0px', '0px'], 'no padding around the whole page');
  assert.equal(d.strip, 'none', 'no solid strip painted under the status bar');
  assert.deepEqual([d.header.top, d.header.left, d.header.right], [0, 0, d.w], 'glass header runs edge to edge from the top');
  assert.equal(d.seam, 0, 'header and stage-name row meet with no gap');
  assert.ok(d.sameColour, 'header and stage-name row are one colour');
  assert.ok(!d.header.sticky, 'header is not sticky (iOS 26 blurs sticky top bars, wordmark included)');
  assert.ok(d.header.pageColour, 'header is painted in the page colour, matching the band iOS draws under the clock');
  assert.ok(d.wordmarkTop >= IPHONE.top, `header content clears the status bar (${d.wordmarkTop})`);
  assert.ok(d.bar.radius >= 20 && d.bar.blur, 'tab bar is a glass capsule');
  assert.ok(d.bar.left > 0 && d.bar.right < d.w, 'capsule floats clear of the screen sides');
  assert.ok(d.bar.bottom <= d.h - 20, `capsule sits above the home indicator (${d.bar.bottom}/${d.h})`);
  assert.ok(d.bar.bottom - d.bar.top <= 60, 'capsule is no taller than a tab bar');
  assert.equal(d.boardBottom, d.h, 'timetable runs to the bottom edge, under the capsule');
  assert.deepEqual(d.scrollbars, ['none', 'none', 'none', 'none', 'none']);
  // The last show and the end of 我的 can scroll clear of the capsule.
  const lastClear = await dark.eval(async () => {
    const b = document.getElementById('board');
    b.scrollTop = b.scrollHeight;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const blocks = [...document.querySelectorAll('#grid .block')];
    const lowest = Math.max(...blocks.map((x) => x.getBoundingClientRect().bottom));
    return lowest <= document.querySelector('.tabbar').getBoundingClientRect().top;
  });
  assert.ok(lastClear, 'the latest show scrolls above the capsule');
  await dark.tap('#tabMine');
  await dark.until(() => document.getElementById('aboutBtn'));
  const mineClear = await dark.eval(async () => {
    const m = document.getElementById('mineView');
    m.scrollTop = m.scrollHeight;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return document.getElementById('aboutBtn').getBoundingClientRect().bottom <= document.querySelector('.tabbar').getBoundingClientRect().top;
  });
  assert.ok(mineClear, 'the end of 我的 scrolls above the capsule');
  await dark.tap('#aboutBtn');
  const scrim = await dark.eval(() => { const r = document.getElementById('scrim').getBoundingClientRect(); return { top: r.top, h: r.height }; });
  assert.deepEqual(scrim, { top: 0, h: d.h }, 'the sheet scrim covers the status bar area too');
  await closePage(dark);

  // Light: same glass; the wordmark is two-tone like in dark (its colours: the wordmark test below).
  const light = await open(`${main.base}/${SLUG}/`, { safeArea: IPHONE, theme: 'light' });
  const l = await light.eval(layout);
  assert.equal(l.strip, 'none');
  assert.ok(l.header.pageColour && l.bar.blur);
  assert.match(l.wordmarkShadow.replaceAll('rgba(0, 0, 0, 0)', ''), /[a-z]\(/, `light wordmark has a colour underneath (${l.wordmarkShadow})`);

  // More stages to the right → fade on the right edge, gone once scrolled to the end. (This origin reopens on
  // 我的 from the dark run; switching to 排團 must recompute the fade.)
  await light.tap('#day1');
  assert.equal(await light.eval(`document.getElementById('pickView').classList.contains('more-right')`), true);
  await light.until(() => getComputedStyle(document.getElementById('pickView'), '::after').opacity === '1');
  await light.eval(`(() => { const b = document.getElementById('board'); b.scrollLeft = b.scrollWidth; b.dispatchEvent(new Event('scroll')); })()`);
  await light.until(() => !document.getElementById('pickView').classList.contains('more-right'));
  await closePage(light);
  const wide = await open(`${main.base}/${SLUG}/`, { width: 1280, height: 900, mobile: false });
  assert.equal(await wide.eval(`document.getElementById('pickView').classList.contains('more-right')`), false, 'all stages fit: no fade');
  await closePage(wide);
  await main.close();
});

test('no redundant cues on things that are obviously tappable (no 前往, no arrows, no tap hints)', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${SLUG}/`);
  await page.tap('#searchBtn');
  assert.equal(await page.eval(`document.getElementById('spRes').innerText.trim()`), '', 'empty search: the placeholder says enough');
  await page.type('落日');
  const item = await page.eval(() => ({ text: document.querySelector('.sp-item').innerText, go: !!document.querySelector('.sp-go') }));
  assert.equal(item.go, false);
  assert.doesNotMatch(item.text, /前往|→/);
  await page.tap('#spClose');
  await page.longPress('.block[data-id="d1-ano"]');
  await page.until(() => !document.getElementById('lpCard').hidden);
  const card = await page.eval(() => ({ plats: [...document.querySelectorAll('#lpEmbed [data-emb], #lpPlat a')].map((a) => a.textContent), hint: !!document.getElementById('lpHint') }));
  assert.deepEqual(card, { plats: ['Spotify', 'Apple Music', 'YouTube'], hint: false });
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.until(() => document.getElementById('lpCard').hidden);
  await page.tap('#tabMine');
  await page.until(() => document.getElementById('aboutBtn'));
  await page.tap('#aboutBtn');
  const about = await page.eval(() => [...document.querySelectorAll('.about-links a b')].map((b) => b.textContent + getComputedStyle(b, '::after').content));
  assert.deepEqual(about, ['原始碼none', 'CLAUDE.mdnone', '原始 artifactnone']);
  await closePage(page);
  await main.close();
});

// Every text box fits: nothing cut off, no "…", at common phone widths.
const CLIPPED = () => {
  const out = [];
  // Clipped = the box hides overflow (or truncates with …) and its content is larger than the box.
  const clipped = (el) => {
    if (el.offsetParent === null) return false;
    const cs = getComputedStyle(el);
    const hides = cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.textOverflow === 'ellipsis' || (cs.webkitLineClamp && cs.webkitLineClamp !== 'none');
    return hides && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
  };
  for (const b of document.querySelectorAll('#grid .block')) {
    if (b.offsetParent === null) continue;
    const kids = [...b.children].filter((c) => !c.classList.contains('hit-tag') && !c.classList.contains('bprog'));
    const used = kids.reduce((n, c) => n + c.getBoundingClientRect().height, 0);
    if (kids.some(clipped) || used > b.clientHeight - 4) out.push(b.dataset.id);
  }
  for (const el of document.querySelectorAll('.tab, .tab *, .sp-item *, .nx *, .alt-row *, .wordmark, .top-sub')) if (clipped(el)) out.push(`${el.className || el.tagName}:${el.textContent.trim().slice(0, 20)}`);
  return out;
};

test('a phone on its side: no header, the timetable from the top edge, the dock still there; upright and on a computer the header stays', { skip: SKIP }, async () => {
  const main = await origin();
  const look = () => {
    const board = document.querySelector('.board').getBoundingClientRect();
    const dock = document.querySelector('.dock').getBoundingClientRect();
    const stage = document.querySelector('#grid .sh').getBoundingClientRect();
    return { header: getComputedStyle(document.getElementById('top')).display !== 'none', boardTop: Math.round(board.top), stagesShown: stage.top >= board.top && stage.bottom <= innerHeight, dockShown: dock.bottom <= innerHeight && dock.top > 0 };
  };
  const side = await open(`${main.base}/${SLUG}/`, { width: 874, height: 402 });
  assert.deepEqual(await side.eval(look), { header: false, boardTop: 0, stagesShown: true, dockShown: true }, 'iPhone on its side');
  assert.deepEqual(await side.eval(CLIPPED), [], 'nothing clipped on its side');
  await closePage(side);
  // Both sides report the island's inset, whichever way the phone is turned.
  const edge = await open(`${main.base}/${SLUG}/`, { width: 874, height: 402, safeArea: { top: 0, bottom: 21, left: 62, right: 62 } });
  await edge.eval('document.fonts.ready');
  const edges = await edge.eval(() => {
    const boardEl = document.querySelector('.board');
    const board = boardEl.getBoundingClientRect();
    const px = (el, prop, pseudo) => parseFloat(getComputedStyle(el, pseudo)[prop]);
    const cols = [...document.querySelectorAll('.col')];
    const last = cols.at(-1);
    const lastHead = [...document.querySelectorAll('.sh')].at(-1);
    return {
      board: [board.left, board.right],
      frame: [px(boardEl, 'borderLeftWidth'), px(boardEl, 'borderTopLeftRadius')],
      rail: [document.querySelector('.times').getBoundingClientRect().left, document.querySelector('.corner').getBoundingClientRect().left],
      hoursClear: Math.min(...[...document.querySelectorAll('.hl')].map((h) => h.getBoundingClientRect().left)) >= 62,
      allStagesFit: boardEl.scrollWidth <= boardEl.clientWidth,
      lastColRight: last.getBoundingClientRect().right,
      colourToEdge: [px(last, 'width', '::after'), px(lastHead, 'width', '::after')],
      blocksClear: Math.max(...[...last.querySelectorAll('.block')].map((b) => b.getBoundingClientRect().right)) <= 874 - 62,
    };
  });
  assert.deepEqual(edges, {
    board: [0, 874],
    frame: [0, 0],
    rail: [0, 0],
    hoursClear: true,
    allStagesFit: true,
    lastColRight: 874 - 62,
    colourToEdge: [62, 62],
    blocksClear: true,
  }, 'on its side the board reaches both screen edges and its content stays clear of the island');
  assert.deepEqual(await edge.eval(CLIPPED), [], 'nothing clipped between the insets');
  await closePage(edge);
  const upright = await open(`${main.base}/${SLUG}/`, { width: 402, height: 874 });
  assert.equal((await upright.eval(look)).header, true, 'upright');
  await closePage(upright);
  const laptop = await open(`${main.base}/${SLUG}/`, { width: 900, height: 450, mobile: false });
  assert.equal((await laptop.eval(look)).header, true, 'a short computer window keeps it');
  assert.equal(await laptop.eval(`parseFloat(getComputedStyle(document.querySelector('.board')).borderTopLeftRadius)`), 14, 'and keeps its framed board');
  await closePage(laptop);
  await main.close();
});

// An app, not an article: a long press or a drag on the planner never picks up text to select or copy (an iPhone Duo
// selected 「DAY 1」 and showed its loupe on the stage names). Text boxes still take typing and copying.
test('nothing on the planner selects on a long press; the search box and text boxes still do', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${SLUG}/`, { width: 402, height: 874 });
  const none = (sels) => page.eval((list) => list.map((q) => [q, getComputedStyle(document.querySelector(q)).userSelect]).filter(([, v]) => v !== 'none').map(([q]) => q), sels);
  assert.deepEqual(await none(['.wordmark', '.top-sub', '#grid .sh b', '#grid .hl', '#grid .block .nm', '#day1', '.dock .tab']), [], 'the board, header and dock');
  await page.longPress('.block[data-id="d1-ano"]');
  await page.until(() => !document.getElementById('lpCard').hidden && document.querySelector('#lpBio p'));
  assert.deepEqual(await none(['#lpName', '.lp-time', '#lpBio p']), [], 'the artist card');
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.until(() => document.getElementById('lpCard').hidden);
  await page.tap('#tabMine');
  await page.until(() => document.getElementById('aboutBtn'));
  await page.tap('#aboutBtn');
  await page.until(() => document.querySelector('.about-p'));
  assert.deepEqual(await none(['#sheetTitle', '.about-p', '.about-feats li', '.about-meta']), [], '關於');
  assert.notEqual(await page.eval(() => getComputedStyle(document.getElementById('spInput')).userSelect), 'none', 'the search box takes typing');
  const box = await page.eval(() => {
    const t = document.createElement('textarea');
    document.body.append(t);
    const v = getComputedStyle(t).userSelect;
    t.remove();
    return v;
  });
  assert.notEqual(box, 'none', 'a text box (backup link) can be selected and copied');
  await closePage(page);
  await main.close();
});

// iPhone Duo, closed: Safari leaves the page 382 × 580 points. A short upright screen gets a one-line header (the date
// beside the wordmark; the place moves to 關於) with smaller buttons that still take a 44-point tap, so the timetable
// shows more. A tall phone keeps the two lines.
test('a short upright screen: a one-line header (date only, place in 關於) with smaller buttons; a tall phone keeps two lines', { skip: SKIP }, async () => {
  const main = await origin();
  const look = () => {
    const top = document.getElementById('top').getBoundingClientRect();
    const lines = [...document.querySelectorAll('#topSub .ts-l')].filter((l) => getComputedStyle(l).display !== 'none');
    const btn = document.getElementById('themeBtn').getBoundingClientRect();
    const hit = (x, y) => document.elementFromPoint(x, y)?.closest('#themeBtn') != null;
    return {
      header: Math.round(top.height),
      lines: lines.map((l) => l.textContent),
      board: Math.round(document.querySelector('.board').getBoundingClientRect().top),
      // A 44-point target: a finger just outside the drawn button still hits it.
      tap: Math.round(btn.width) < 44 ? [hit(btn.left + btn.width / 2, btn.bottom + 5), hit(btn.right + 5, btn.top + btn.height / 2)] : [true, true],
    };
  };
  const closed = await open(`${main.base}/${SLUG}/`, { width: 382, height: 580 });
  await closed.eval('document.fonts.ready');
  const short = await closed.eval(look);
  assert.ok(short.header <= 40, `header ${short.header}px`);
  assert.deepEqual(short.lines, ['2026.11.07–08'], 'the date only');
  assert.equal(short.board, short.header, 'the board right under it');
  assert.deepEqual(short.tap, [true, true], 'the smaller buttons still take a 44-point tap');
  assert.deepEqual(await closed.eval(CLIPPED), [], 'nothing clipped');
  await closed.tap('#tabMine');
  await closed.until(() => document.getElementById('aboutBtn'));
  await closed.tap('#aboutBtn');
  await closed.until(() => document.querySelector('.about-when'));
  assert.equal(await closed.eval(`document.querySelector('.about-when').textContent`), '2026.11.07–08・臺南觀夕平臺大草皮', 'the place is in 關於');
  await closePage(closed);
  const tall = await open(`${main.base}/${SLUG}/`, { width: 402, height: 874 });
  const t = await tall.eval(look);
  assert.deepEqual([t.header, t.lines], [64, ['2026.11.07–08', '臺南觀夕平臺大草皮']], 'a tall phone keeps both lines');
  await closePage(tall);
  await main.close();
});

// iPhone Duo, open: 951 × 537 points in Safari (951 × 669 as a Home Screen app) — wide, but short. Like a phone on its
// side, the board runs edge to edge without its frame, under a one-line header (date and place side by side) that
// stays, so 繁中/EN and the theme are still there. An iPad and a computer keep the framed board.
test('wide and short (iPhone Duo open): the board edge to edge under a one-line header; an iPad and a computer keep the frame', { skip: SKIP }, async () => {
  const main = await origin();
  const look = () => {
    const b = document.querySelector('.board');
    const r = b.getBoundingClientRect();
    const top = document.getElementById('top').getBoundingClientRect();
    const lines = [...document.querySelectorAll('#topSub .ts-l')].map((l) => l.getBoundingClientRect());
    return {
      board: [Math.round(r.left), Math.round(r.right)],
      frame: [parseFloat(getComputedStyle(b).borderLeftWidth), parseFloat(getComputedStyle(b).borderTopLeftRadius)],
      header: Math.round(top.height),
      under: Math.round(r.top) === Math.round(top.bottom),
      oneLine: lines.every((l) => Math.abs(l.top - lines[0].top) < 2),
      allStages: b.scrollWidth <= b.clientWidth,
    };
  };
  for (const [width, height] of [[951, 537], [951, 669]]) {
    const page = await open(`${main.base}/${SLUG}/`, { width, height });
    await page.eval('document.fonts.ready');
    const v = await page.eval(look);
    assert.ok(v.header <= 40, `${width}×${height}: header ${v.header}px`);
    assert.deepEqual({ ...v, header: true }, { board: [0, width], frame: [0, 0], header: true, under: true, oneLine: true, allStages: true }, `${width}×${height}`);
    assert.deepEqual(await page.eval(CLIPPED), [], `${width}×${height}: nothing clipped`);
    await closePage(page);
  }
  for (const [width, height, mobile, what] of [[1180, 820, true, 'iPad on its side'], [1280, 700, false, 'a computer']]) {
    const page = await open(`${main.base}/${SLUG}/`, { width, height, mobile });
    const v = await page.eval(look);
    assert.deepEqual([v.frame[1], v.header, v.oneLine], [14, 64, false], what);
    await closePage(page);
  }
  await main.close();
});

// The artist card on a wide, short screen: side by side — the stage, time, name, buttons and players on the left, the
// intro and its sources on the right — so the card doesn't scroll on an open iPhone Duo. Upright phones keep the tall card.
test('the artist card on a wide, short screen sits side by side and does not scroll; upright it stays one column', { skip: SKIP }, async () => {
  const main = await origin();
  const look = () => {
    const card = document.getElementById('lpCard');
    const m = card.querySelector('.lp-main').getBoundingClientRect();
    const bio = document.getElementById('lpBio').getBoundingClientRect();
    const sc = (el) => el.scrollHeight > el.clientHeight + 1;
    return {
      sideBySide: bio.left >= m.right - 1 && Math.abs(bio.top - m.top) < 2,
      cardScrolls: sc(card),
      leftScrolls: sc(card.querySelector('.lp-main')),
      width: Math.round(card.getBoundingClientRect().width),
    };
  };
  const openCard = async (page) => {
    await page.send('Network.setBlockedURLs', { urls: ['*open.spotify.com*', '*embed.music.apple.com*', '*youtube-nocookie.com*'] });
    await page.longPress('.block[data-id="d1-ano"]');
    await page.until(() => !document.getElementById('lpCard').hidden && document.querySelector('#lpBio p'));
    await page.eval('new Promise((r) => setTimeout(r, 450))'); // the pop-in animation
  };
  const duo = await open(`${main.base}/${SLUG}/`, { width: 951, height: 537 });
  await openCard(duo);
  const d = await duo.eval(look);
  assert.deepEqual({ ...d, width: d.width >= 640 }, { sideBySide: true, cardScrolls: false, leftScrolls: false, width: true }, 'iPhone Duo open');
  await closePage(duo);
  const phone = await open(`${main.base}/${SLUG}/`, { width: 402, height: 874 });
  await openCard(phone);
  const p = await phone.eval(look);
  assert.deepEqual([p.sideBySide, p.width], [false, 340], 'an upright phone keeps the tall card');
  await closePage(phone);
  await main.close();
});

test('Liquid Glass: one lens per tab bar (dock and map page) follows the chosen tab and a dragging finger; the dock shrinks scrolling down, comes back scrolling up', { skip: SKIP }, async () => {
  const main = await pictureOrigin();
  const page = await open(`${main.base}/${SLUG}/`, { width: 402, height: 874 });
  await page.eval('document.fonts.ready');
  const lensOn = (barSel) => page.eval((sel) => {
    const bar = document.querySelector(sel);
    const l = bar.querySelector('.glass-lens').getBoundingClientRect();
    const on = bar.querySelector('.tab[aria-pressed="true"]').getBoundingClientRect();
    return { glass: bar.classList.contains('has-lens'), off: Math.round(Math.abs(l.left - on.left) + Math.abs(l.width - on.width)) };
  }, barSel);
  const settle = () => sleep(600);
  // The chosen tab is clear glass; the lens sits under it, also after switching.
  assert.equal(await page.eval(() => getComputedStyle(document.querySelector('.dock .tab[aria-pressed="true"]')).backgroundColor), 'rgba(0, 0, 0, 0)');
  assert.deepEqual(await lensOn('.dock .tabbar'), { glass: true, off: 0 });
  await page.tap('#day2');
  await settle();
  assert.deepEqual(await lensOn('.dock .tabbar'), { glass: true, off: 0 }, 'slid to DAY 2');
  // Drag from DAY 2 across to 我的 and let go there: that tab is chosen.
  const pt = (sel) => page.eval((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
  const a = await pt('#day2');
  const b = await pt('#tabMine');
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y }] });
  for (let i = 1; i <= 6; i++) await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + ((b.x - a.x) * i) / 6, y: a.y }] });
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.until(() => document.getElementById('tabMine').getAttribute('aria-pressed') === 'true');
  await settle();
  assert.deepEqual(await lensOn('.dock .tabbar'), { glass: true, off: 0 }, 'dragged onto 我的');
  // Scrolling the timetable down shrinks the dock; back up, it returns. Sideways does nothing.
  await page.tap('#day1');
  const small = () => page.eval(() => document.getElementById('dock').classList.contains('small'));
  const scrollBy = (dx, dy) => page.eval(async ([x, y]) => { const b = document.querySelector('.board'); for (let i = 0; i < 6; i++) { b.scrollBy(x / 6, y / 6); await new Promise((r) => requestAnimationFrame(r)); } }, [dx, dy]);
  await scrollBy(240, 0);
  assert.equal(await small(), false, 'sideways: no change');
  await scrollBy(0, 400);
  assert.equal(await small(), true, 'scrolling down: smaller');
  await scrollBy(0, -120);
  assert.equal(await small(), false, 'scrolling up: back');
  // The map page's tab bar is the same glass, with its own lens.
  await page.tap('#mapBtn');
  await page.until(() => !document.querySelector('.mv:not(.mv-wait)').hidden);
  await settle();
  assert.deepEqual(await lensOn('.mv-bar .tabbar'), { glass: true, off: 0 });
  assert.equal(await page.eval(() => getComputedStyle(document.querySelector('.mv-bar .tabbar')).backdropFilter), await page.eval(() => getComputedStyle(document.querySelector('.dock .tabbar')).backdropFilter), 'same glass');
  await page.tap('.mv [data-mv="2"]');
  await settle();
  assert.deepEqual(await lensOn('.mv-bar .tabbar'), { glass: true, off: 0 }, 'map lens slid to DAY 2');
  await closePage(page);
  await main.close();
});

test('controls live at the bottom: day tabs, 我的 and search in the dock; header has none', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${SLUG}/`, { safeArea: { top: 59, bottom: 34 } });
  const lay = await page.eval(() => {
    const dock = document.querySelector('.dock-row').getBoundingClientRect();
    const ids = ['day1', 'day2', 'tabMine', 'searchBtn'].map((id) => document.getElementById(id).getBoundingClientRect());
    return { headerButtons: [...document.querySelectorAll('.top button')].map((b) => b.id).join(), dockTop: dock.top, h: innerHeight, inDock: ids.every((r) => r.top >= dock.top - 1 && r.bottom <= dock.bottom + 1), lowest: Math.max(...ids.map((r) => r.bottom)) };
  });
  assert.equal(lay.headerButtons, 'langBtn,themeBtn', 'the header only holds EN／中 and the light/dark switch');
  assert.ok(lay.inDock, 'day tabs, 我的 and search sit in the bottom dock');
  assert.ok(lay.dockTop > lay.h * 0.8, `dock is in the thumb zone (${Math.round(lay.dockTop)}/${lay.h})`);
  assert.ok(lay.lowest <= lay.h - 20, 'controls clear the home indicator');

  // Day tabs switch the board; from 我的 they bring the board back on that day.
  await page.tap('#day2');
  assert.equal(await page.eval(`document.getElementById('day2').getAttribute('aria-pressed') + document.getElementById('pickView').hidden`), 'truefalse');
  await page.tap('.block[data-id="d2-coldrain"]');
  await page.tap('.block[data-id="d2-milena"]');
  await page.tap('#day1');
  await page.tap('.block[data-id="d1-sunny-day-service"]');
  await page.tap('.block[data-id="d1-ggteens"]');
  assert.equal(await page.eval(`document.getElementById('mineSub').textContent`), '4 組 · 撞 1', 'count and clash as the tab\'s second line');
  await page.tap('#tabMine');
  assert.equal(await page.eval(`[document.getElementById('tabMine').getAttribute('aria-pressed'), document.getElementById('day1').getAttribute('aria-pressed')].join()`), 'true,false');
  await page.tap('#day2');
  assert.equal(await page.eval(`[document.getElementById('mineView').hidden, document.getElementById('day2').getAttribute('aria-pressed')].join()`), 'true,true');

  // Search opens at the bottom, field last (closest to the thumb and the keyboard).
  await page.tap('#searchBtn');
  await page.until(() => document.getElementById('sp').getAnimations().every((a) => a.playState === 'finished'));
  const sp = await page.eval(() => { const s = document.getElementById('sp').getBoundingClientRect(); const f = document.getElementById('spInput').getBoundingClientRect(); return { bottom: Math.round(s.bottom), field: Math.round(f.bottom), h: innerHeight }; });
  assert.equal(sp.bottom, sp.h, 'search panel is anchored to the bottom');
  assert.ok(sp.field > sp.h - 110, `search field near the bottom (${sp.field}/${sp.h})`);
  await page.type('ana');
  assert.match(await page.eval(`document.getElementById('spRes').innerText`), /名字相近[\s\S]*ano/);
  await page.tap('#spClose');

  // The header icon is the one place to switch the theme: 關於 has no second copy of it.
  await page.tap('#tabMine');
  await page.until(() => document.getElementById('aboutBtn'));
  await page.tap('#aboutBtn');
  await page.until(() => document.querySelector('.about-faq'));
  assert.equal(await page.eval(`document.querySelectorAll('.sheet [data-theme-set], .sheet .about-theme').length`), 0);
  await closePage(page);
  await main.close();
});

test('浪人祭 header: the year leaves the wordmark; date over place on its right, whole at 390 and 320 px, in Chinese and English', { skip: SKIP }, async () => {
  const main = await origin();
  for (const [width, lang] of [[390, 'zh'], [320, 'zh'], [320, 'en']]) {
    const page = await open(`${main.base}/${SLUG}/`, { width, seed: { [`fp:${SLUG}:lang`]: lang } });
    await page.eval('document.fonts.ready');
    const h = await page.eval(() => {
      const ls = [...document.querySelectorAll('#topSub .ts-l')];
      const r = ls.map((l) => l.getBoundingClientRect());
      const sub = document.querySelector('.wordmark small');
      const wm = document.querySelector('.wordmark').getBoundingClientRect();
      return {
        lines: ls.map((l) => l.textContent), stacked: r.length === 2 && r[0].bottom <= r[1].top + 1,
        year: sub ? getComputedStyle(sub).display : 'none', rightOfWordmark: r.every((x) => x.left >= wm.right),
        whole: ls.every((l) => l.scrollWidth <= l.clientWidth + 1) && r[0].height < 20,
      };
    });
    assert.deepEqual(h, { lines: ['2026.11.07–08', '臺南觀夕平臺大草皮'], stacked: true, year: 'none', rightOfWordmark: true, whole: true }, `${width}px ${lang}`);
    await closePage(page);
  }
  await main.close();
});

// Each timetable name or talk title as lines, with what reads badly: a last line of one character, an English word
// split in two.
const BREAKS = () => [...document.querySelectorAll('#grid .block')].flatMap((b) => [...b.querySelectorAll('.nm, .nt')].map((el) => {
  const marks = [];
  for (const n of el.childNodes) {
    if (n.nodeType !== 3) continue;
    for (let i = 0; i < n.data.length; i++) {
      if (/\s/.test(n.data[i])) { marks.push({ ch: n.data[i] }); continue; }
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
      const boxes = r.getClientRects();
      marks.push({ ch: n.data[i], top: Math.round(boxes[boxes.length - 1].top) });
    }
  }
  const lines = []; let top = null; let split = false; let prev = null;
  for (const m of marks) {
    if (m.top === undefined) { if (lines.length) lines[lines.length - 1] += m.ch; prev = null; continue; }
    if (top === null || Math.abs(m.top - top) > 3) {
      if (top !== null && prev && /[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(m.ch)) split = true;
      lines.push(m.ch); top = m.top;
    } else lines[lines.length - 1] += m.ch;
    prev = m.ch;
  }
  const L = lines.map((x) => x.trim());
  return { id: b.dataset.id, lines: L, bad: split || (L.length > 1 && [...L[L.length - 1]].length === 1) };
}));

test('timetable names never end on a line of one character or split an English word; 我是機車少女 stays on one line, 王鍾惟 whole', { skip: SKIP }, async () => {
  const main = await origin();
  for (const [lang, width] of [['zh', 402], ['zh', 320], ['en', 402]]) {
    const page = await open(`${main.base}/${SLUG}/`, { width, seed: { [`fp:${SLUG}:lang`]: lang } });
    await page.eval('document.fonts.ready');
    const all = [];
    for (const d of [1, 2]) {
      await page.tap(`#day${d}`);
      await page.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
      all.push(...await page.eval(BREAKS));
    }
    const bad = all.filter((x) => x.bad).map((x) => `${x.id}: ${x.lines.join('／')}`);
    // English: two names are single words wider than a stage column even at the smallest size; nothing to do there.
    const known = lang === 'en' ? ['d2-whateveryousay-talk', 'd2-strongstrong-talk'] : [];
    assert.deepEqual(bad.filter((x) => !known.some((k) => x.startsWith(k + ':'))), [], `${lang} ${width}px`);
    if (lang === 'zh') {
      const by = (id) => all.find((x) => x.id === id).lines;
      assert.deepEqual(by('d2-imdifficult'), ['我是機車少女']);
      assert.deepEqual(by('d1-vuize'), ['Vuize', '王鍾惟']);
    }
    await closePage(page);
  }
  await main.close();
});

test('no text is cut off or replaced with "…" at 390, 375 and 320 px', { skip: SKIP }, async () => {
  const main = await origin();
  for (const width of [390, 375, 320]) {
    const page = await open(`${main.base}/${SLUG}/`, { width, height: 844, time: '2026-11-08T15:30:00+08:00' });
    await page.eval('document.fonts.ready');
    const found = [];
    for (const d of [1, 2]) {
      await page.tap(`#day${d}`);
      await page.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
      found.push(...await page.eval(CLIPPED));
    }
    // A long billing in the next-up bar, the search list and a 備選 row.
    await page.tap('.block[data-id="d2-whateveryousay-talk"]');
    await page.tap('.block[data-id="d2-robot-swing"]');
    await page.tap('.block[data-id="d2-azikazin-magic-world"]');
    await page.tap('#searchBtn');
    await page.type('A_Root');
    found.push(...await page.eval(CLIPPED));
    await page.tap('#spClose');
    await page.tap('#tabMine');
    await page.until(() => document.getElementById('aboutBtn'));
    found.push(...await page.eval(CLIPPED));
    assert.deepEqual([...new Set(found)], [], `clipped at ${width}px`);
    await closePage(page);
  }
  await main.close();
});

test('light/dark icon in the header flips the theme, and flipping back to what the system shows follows the system again', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${SLUG}/`, { theme: 'dark' });
  const state = () => page.eval(`[document.documentElement.getAttribute('data-theme'), localStorage.getItem('fp:${SLUG}:theme'), document.getElementById('themeBtn').getAttribute('aria-label')].join('|')`);
  assert.equal(await page.eval(`document.getElementById('themeBtn').getAttribute('aria-label')`), '切換成淺色模式');
  await page.tap('#themeBtn');
  assert.equal(await state(), 'light|light|切換成深色模式', 'light, chosen and remembered');
  await page.reload();
  await page.until(() => document.querySelectorAll('#grid .block').length > 0);
  assert.equal(await page.eval(`document.documentElement.getAttribute('data-theme')`), 'light', 'still light after a reload');
  await page.tap('#themeBtn');
  assert.equal(await state(), '|system|切換成淺色模式', 'back to dark, which is what the system shows: follows the system again');
  // Following the system means a system switch to light now shows light, with no tap.
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await page.until(() => document.getElementById('themeBtn').getAttribute('aria-label') === '切換成深色模式');
  assert.equal(await page.eval(`document.documentElement.hasAttribute('data-theme')`), false);
  await closePage(page);
  await main.close();
});


test('no × buttons: tap a 我的 item for its card (remove from there); tap outside to close the card', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${SLUG}/`);
  await page.tap('.block[data-id="d1-nell"]');
  await page.tap('.block[data-id="d1-ano"]');
  await page.tap('#tabMine');
  await page.until(() => document.querySelector('.item[data-id="d1-nell"]'));
  assert.equal(await page.eval(`document.querySelectorAll('#mineIn .rm').length`), 0, 'no × on list items');
  await page.tap('.item[data-id="d1-nell"]');
  await page.until(() => !document.getElementById('lpCard').hidden);
  const card = await page.eval(() => {
    const x = document.querySelector('#lpCard [data-lp="close"]');
    return { name: document.getElementById('lpName').textContent, remove: !!document.querySelector('[data-lp-act="remove"]'), closeVisible: !!x && x.getBoundingClientRect().width > 1 };
  });
  assert.deepEqual(card, { name: 'NELL', remove: true, closeVisible: false });
  await page.tap('[data-lp-act="remove"]');
  await page.until(() => !document.querySelector('.item[data-id="d1-nell"]'));
  assert.equal(await page.eval(`document.getElementById('mineSub').textContent`), '1 組');
  // Tap outside the card closes it.
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 8, y: 120, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 8, y: 120, button: 'left', clickCount: 1 });
  await page.until(() => document.getElementById('lpCard').hidden);
  await closePage(page);
  await main.close();
});


/* ---------------- megaport2026: map, players, English, the 巧虎 draw ---------------- */
const MP = 'megaport2026';
const mp = loadEvent(MP);

test('megaport: 12 stages, both days, and vagabond keeps no map or language buttons', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${MP}/`, { time: '2026-03-01T12:00:00+08:00' });
  for (const day of [1, 2]) {
    await page.tap(`#day${day}`);
    const n = await page.eval(`[document.querySelectorAll('#grid .sh').length, document.querySelectorAll('#grid .block').length]`);
    assert.deepEqual(n, [12, mp.schedule.filter((x) => x.day === day).length], `day ${day}`);
  }
  assert.equal(await page.eval(`!!document.getElementById('mapBtn') && !!document.getElementById('langBtn')`), true);
  await closePage(page);
  const vb = await open(`${main.base}/${SLUG}/`);
  assert.deepEqual(await vb.eval(`[!!document.getElementById('mapBtn'), !!document.getElementById('langBtn')]`), [true, true], 'vagabond: the i button (official links, directions), and EN／中 since its official English timetable is in');
  await closePage(vb);
  await main.close();
});

test('megaport map: official images, stage hotspots with what is on and walking directions', { skip: SKIP }, async () => {
  const { at } = await pictureServer();
  const root = path.join(tmp, 'mp-map');
  theirSite(root, 'e2e-mp-map', at, ['map', 'day_1']);
  const main = await serve({ root, port: 0 });
  const page = await open(`http://127.0.0.1:${main.port}/${MP}/`, { time: '2026-03-21T15:00:00+08:00' });
  await page.tap('#mapBtn');
  await page.until(() => { const i = document.getElementById('mvImg'); return i && i.complete && i.naturalWidth > 0 && document.getElementById('mvPan').offsetWidth > 0; });
  const spots = await page.eval(`[...document.querySelectorAll('[data-spot]')].map((b) => b.dataset.spot)`);
  assert.deepEqual(spots.sort(), Object.keys(mp.venue.map.regions).sort(), 'one hotspot per stage on the map');
  await page.tap('[data-spot="SO"]');
  await page.until(() => !document.getElementById('mvPop').hidden);
  const pop = await page.eval(() => ({ text: document.getElementById('mvPop').innerText, go: document.querySelector('.mv-go')?.getAttribute('href') || '' }));
  assert.match(pop.text, /南霸天/);
  assert.match(pop.text, /接下來/, 'festival day: what is next on that stage');
  assert.match(pop.go, /22\.61653,120\.28367/, 'directions to the stage coordinates');
  // An upcoming show in the popup jumps to it on the board.
  await page.tap('#mvPop [data-go]');
  await page.until(() => document.querySelector('.mv').hidden && document.querySelector('.block.located'));
  // The day timetables are plain images, no hotspots.
  await page.tap('#mapBtn');
  await page.tap('[data-mv="1"]');
  await page.until(() => /day_1/.test(document.getElementById('mvImg').getAttribute('src')));
  assert.equal(await page.eval(`document.querySelectorAll('[data-spot]').length`), 0);
  await page.tap('[data-mv-close]');
  await page.until(() => document.querySelector('.mv').hidden);
  await closePage(page);
  await main.close();
});

test('megaport card: players from the streaming IDs, tabs per member, intro kept', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${MP}/`, { time: '2026-03-01T12:00:00+08:00' });
  await page.longPress('.block[data-id="d1-so-1"]');
  await page.until(() => !document.getElementById('lpCard').hidden && document.querySelector('#lpEmbed iframe'));
  await sleep(300); // the card ignores touches for a moment after the long press lifts
  const one = await page.eval(() => ({ src: document.querySelector('#lpEmbed iframe').src, tabs: [...document.querySelectorAll('[data-emb]')].map((b) => b.textContent) }));
  assert.match(one.src, /open\.spotify\.com\/embed\/artist\/4IlxI05VmVDx8ShdgKEnLK/);
  assert.deepEqual(one.tabs, ['Spotify', 'Apple Music', 'YouTube']);
  await page.tap('[data-emb="appleMusic"]');
  assert.match(await page.eval(`document.querySelector('#lpEmbed iframe').src`), /embed\.music\.apple\.com\/tw\/album\//);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.until(() => document.getElementById('lpCard').hidden);
  await page.longPress('.block[data-id="d1-ct-2"]');
  await page.until(() => !document.getElementById('lpCard').hidden);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-lp-tab]')].map((b) => b.textContent)`), ['LAWA', 'Angie安吉']);
  await closePage(page);
  await main.close();
});

test('megaport in English: labels, stage and artist names switch, and it is remembered', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${MP}/`, { time: '2026-03-01T12:00:00+08:00' });
  await page.tap('#langBtn');
  await page.waitFor('Page.loadEventFired').catch(() => {});
  await page.until(() => document.documentElement.lang === 'en' && document.querySelectorAll('#grid .block').length > 0);
  const en = await page.eval(() => ({
    tab: document.querySelector('#tabMine b').textContent,
    stage: document.querySelector('#grid .sh b').textContent,
    block: document.querySelector('.block[data-id="d1-so-1"] .nm').textContent,
    word: document.getElementById('wordmarkText').textContent,
    sub: document.getElementById('topSub').textContent,
    btn: document.getElementById('langBtn').textContent,
  }));
  assert.deepEqual(en, { tab: 'Picks', stage: 'SOUTHERN OVERLORD', block: 'The Chairs', word: 'Megaport', sub: 'Mar 21–22 · Kaohsiung Pier-2', btn: '中' });
  await page.reload();
  await page.until(() => document.querySelectorAll('#grid .block').length > 0);
  assert.equal(await page.eval(`document.documentElement.lang`), 'en', 'language is remembered');
  await page.tap('#langBtn');
  await page.until(() => document.documentElement.lang !== 'en' && document.querySelectorAll('#grid .block').length > 0);
  assert.equal(await page.eval(`document.querySelector('#tabMine b').textContent`), '我的');
  await closePage(page);
  await main.close();
});

test('megaport lottery: 巧虎 always wins, and drawing again earns a telling-off', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${MP}/`, { time: '2026-03-01T12:00:00+08:00' });
  await page.tap('.block[data-id="d1-kd-1"]');
  await page.tap('.block[data-id="d1-dg-4"]');
  await page.tap('#tabMine');
  await page.until(() => document.querySelector('.cluster .draw'));
  for (let round = 0; round < 3; round++) {
    await page.tap('.cluster .draw');
    await page.tap('[data-act="spin"]');
    await page.until(() => document.querySelector('[data-act="accept"]'), { ms: 15000 });
    const r = await page.eval(`document.getElementById('lotResult').innerText`);
    assert.match(r, /小朋友就是要看[\s\S]*巧虎/, `round ${round}: 巧虎 wins`);
    if (round < 2) {
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await page.until(() => document.getElementById('sheet').hidden);
      continue;
    }
    await page.tap('[data-act="spin"]');
    await page.until(() => document.querySelector('.lot-scold'));
    assert.equal(await page.eval(`document.querySelector('.lot-scold').textContent`), '小朋友就是要看巧虎！');
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('#lotActions button')].map((b) => b.textContent)`), ['好👌🏻']);
    await page.tap('[data-act="accept"]');
  }
  assert.equal(await page.eval(`document.querySelector('.go-tag') && document.querySelector('.go-tag').closest('.item').dataset.id`), 'd1-kd-1');
  await closePage(page);
  await main.close();
});

test('megaport: nothing clipped at 390 and 320 px, in Chinese and English; only own-origin requests on load', { skip: SKIP }, async () => {
  const main = await origin();
  for (const width of [390, 320]) {
    for (const lng of ['zh', 'en']) {
      const page = await chrome.newPage({ width, height: 844 });
      const urls = [];
      chrome.conn.listeners.add((m) => { if (m.sessionId === page.sessionId && m.method === 'Network.requestWillBeSent') urls.push(m.params.request.url); });
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `${SEEN} try { localStorage.setItem('fp:${MP}:lang', '${lng}'); } catch (e) {}` });
      await page.goto(`${main.base}/${MP}/`);
      await page.until(() => document.querySelectorAll('#grid .block').length > 0);
      await page.eval('document.fonts.ready');
      const found = [];
      for (const d of [1, 2]) {
        await page.tap(`#day${d}`);
        await page.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
        found.push(...await page.eval(CLIPPED));
      }
      await page.tap('.block[data-id="d2-dx-1"]');
      await page.tap('#tabMine');
      await page.until(() => document.getElementById('aboutBtn'));
      found.push(...await page.eval(CLIPPED));
      assert.deepEqual([...new Set(found)], [], `clipped at ${width}px (${lng})`);
      const foreign = foreignOf(urls, main.base);
      assert.deepEqual(foreign, [], `third-party requests (${lng})`);
      await closePage(page);
    }
  }
  await main.close();
});


/* ---------------- homepage: chiparashi.tw/ lists the events ---------------- */
const HOME_READY = () => document.querySelectorAll('.ticket').length > 0;
// Tickets in page order (coming up, then the finished stubs), each with what its stub says.
const homeCards = () => [...document.querySelectorAll('.ticket')].map((a) => [a.getAttribute('href'), [...a.querySelectorAll('.t-k, .t-n, .t-u')].map((x) => x.textContent).filter(Boolean).join(' ')]);

test('homepage: upcoming events first with a countdown, today on festival days, ended ones last; a card opens the event', { skip: SKIP }, async () => {
  const main = await origin();
  const at = async (time, timezone) => { const p = await open(`${main.base}/`, { time, timezone, ready: HOME_READY }); const c = await p.eval(homeCards); await closePage(p); return c; };
  // Dated events coming up first (soonest first), then the ones waiting for dates, then the ones that are over.
  const TBA = ['megaport2027/', '日期待公布'];
  assert.deepEqual(await at('2026-10-18T12:00:00+08:00'), [['vagabond2026/', '還有 20 天'], TBA, ['megaport2026/', '已結束']]);
  assert.deepEqual(await at('2026-11-06T09:00:00+08:00'), [['vagabond2026/', '明天 開始'], TBA, ['megaport2026/', '已結束']]);
  // 23:30 on day 1 in Tainan, seen from a phone set to New York time (still the 7th in Taipei).
  assert.deepEqual(await at('2026-11-07T23:30:00+08:00', 'America/New_York'), [['vagabond2026/', '今天 DAY 1 進行中'], TBA, ['megaport2026/', '已結束']]);
  assert.deepEqual(await at('2026-11-09T09:00:00+08:00'), [TBA, ['megaport2026/', '已結束'], ['vagabond2026/', '已結束']], 'over: the one in site.json "last" goes to the bottom');
  assert.deepEqual(await at('2026-03-01T12:00:00+08:00'), [['megaport2026/', '還有 20 天'], ['vagabond2026/', '還有 251 天'], TBA], 'soonest first');
  const page = await open(`${main.base}/`, { ready: HOME_READY });
  await page.tap('.ticket[href="vagabond2026/"]');
  await page.until(() => location.pathname === '/vagabond2026/' && document.querySelectorAll('#grid .block').length > 0);
  await closePage(page);
  await main.close();
});

test('homepage: theme switch top-right, nothing clipped, no arrows or 前往, only own-origin requests', { skip: SKIP }, async () => {
  const main = await origin();
  for (const width of [390, 320]) {
    const page = await chrome.newPage({ width, height: 844 });
    const urls = [];
    chrome.conn.listeners.add((m) => { if (m.sessionId === page.sessionId && m.method === 'Network.requestWillBeSent') urls.push(m.params.request.url); });
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await page.goto(`${main.base}/`);
    await page.until(HOME_READY);
    await page.until(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
    const found = await page.eval(() => {
      const out = [];
      for (const el of document.querySelectorAll('body *')) {
        if (el.offsetParent === null || el.tagName === 'SCRIPT') continue;
        const cs = getComputedStyle(el);
        const hides = cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.textOverflow === 'ellipsis' || (cs.webkitLineClamp && cs.webkitLineClamp !== 'none');
        if (hides && el.children.length === 0 && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) out.push(el.textContent.trim().slice(0, 20));
        const r = el.getBoundingClientRect();
        if (r.right > innerWidth + 1) out.push(`overflows: ${el.className || el.tagName}`);
      }
      return out;
    });
    assert.deepEqual(found, [], `clipped at ${width}px`);
    // The festivals come first: the first ticket starts on the first screen, above the make-your-own card.
    const first = await page.eval(() => ({ ticket: Math.round(document.querySelector('#next .ticket').getBoundingClientRect().top), make: Math.round(document.querySelector('.make').getBoundingClientRect().top), h: innerHeight }));
    assert.ok(first.ticket < first.h * 0.6 && first.ticket < first.make, `${width}px: ticket at ${first.ticket} of ${first.h}`);
    assert.doesNotMatch(await page.eval('document.body.innerText'), /前往|→|›|»/);
    const btn = await page.eval(() => { const r = document.getElementById('themeBtn').getBoundingClientRect(); return { right: innerWidth - r.right < 40, top: r.top < 80, label: document.getElementById('themeBtn').getAttribute('aria-label') }; });
    assert.deepEqual(btn, { right: true, top: true, label: '切換成淺色模式' });
    await page.tap('#themeBtn');
    assert.equal(await page.eval(`document.documentElement.dataset.theme + '|' + getComputedStyle(document.body).backgroundColor`), 'light|rgb(241, 238, 236)');
    await page.reload();
    await page.until(HOME_READY);
    assert.equal(await page.eval('document.documentElement.dataset.theme'), 'light', 'remembered');
    await page.tap('#themeBtn');
    assert.equal(await page.eval(`localStorage.getItem('fp:home:theme')`), null, 'back to the system theme forgets the choice');
    const foreign = foreignOf(urls, main.base);
    assert.deepEqual(foreign, []);
    await closePage(page);
  }
  await main.close();
});

test('vagabond card: one recommended song per platform, each tab its own song', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${SLUG}/`);
  await page.send('Network.setBlockedURLs', { urls: PLAYER_HOSTS });
  const a = artists['拍謝少年'];
  const show = schedule.find((s) => s.name.split(/\s+(?:ft\.|×)\s+/)[0] === '拍謝少年'); // 拍謝少年 ft. 謝銘祐: first tab
  await page.tap(`#day${show.day}`);
  await page.longPress(`.block[data-id="${show.id}"]`);
  await page.until(() => !document.getElementById('lpCard').hidden && document.querySelector('#lpEmbed iframe'));
  await sleep(300); // the card ignores touches for a moment after the long press lifts
  const srcs = [];
  for (const k of ['spotifyTrack', 'appleMusicSong', 'youtube']) {
    await page.tap(`[data-emb="${k}"]`);
    srcs.push(await page.eval(`document.querySelector('#lpEmbed iframe').getAttribute('src')`));
  }
  const [album, song] = a.embeds.appleMusicSong.split('?i=');
  assert.match(srcs[0], new RegExp(`^https://open\\.spotify\\.com/embed/track/${a.embeds.spotifyTrack}\\?`));
  assert.match(srcs[1], new RegExp(`^https://embed\\.music\\.apple\\.com/tw/album/${album}\\?i=${song}&`));
  assert.equal(srcs[2], `https://www.youtube-nocookie.com/embed/${a.embeds.youtube}`);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('#lpPlat a')].length`), 0, 'every platform has a song, so no link buttons');
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.until(() => document.getElementById('lpCard').hidden);
  await closePage(page);
  await main.close();
});

/* ---------------- pages that read without JavaScript (features.pages) ---------------- */
const NOJS_CLIPPED = () => {
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    // .sr-only: screen-reader text, a 1px box on purpose.
    if (el.offsetParent === null || /^(SCRIPT|STYLE)$/.test(el.tagName) || el.classList.contains('sr-only')) continue;
    const r = el.getBoundingClientRect();
    if (r.right > innerWidth + 1) out.push(`wider than the screen: ${el.tagName}.${el.className}`);
    const cs = getComputedStyle(el);
    if (cs.textOverflow === 'ellipsis' || (el.children.length === 0 && cs.overflowX === 'hidden' && el.scrollWidth > el.clientWidth + 1)) out.push(`cut off: ${el.textContent.trim().slice(0, 20)}`);
  }
  return out;
};

test('without JavaScript: the timetable, an artist page and the Claude page read fine at phone width', { skip: SKIP }, async () => {
  const main = await origin();
  for (const width of [390, 320]) {
    const page = await chrome.newPage({ width, height: 844 });
    await page.send('Emulation.setScriptExecutionDisabled', { value: true });
    await page.goto(`${main.base}/${SLUG}/`);
    const app = await page.eval(() => ({
      nojs: document.documentElement.classList.contains('nojs'),
      list: getComputedStyle(document.getElementById('static')).display,
      rows: document.querySelectorAll('#static .static-day li').length,
      board: getComputedStyle(document.getElementById('pickView')).display,
      faq: document.querySelectorAll('#static .static-about h4').length,
      dock: getComputedStyle(document.getElementById('dock')).display,
    }));
    // No empty board and no tab bar; the text timetable, the features and the questions are there to read.
    assert.deepEqual(app, { nojs: true, list: 'block', rows: schedule.length, board: 'none', faq: 3, dock: 'none' });
    assert.deepEqual(await page.eval(NOJS_CLIPPED), [], `timetable at ${width}px`);
    for (const p of [`artists/${artists['拍謝少年'].slug}/`, 'claude/']) {
      await page.goto(`${main.base}/${SLUG}/${p}`);
      assert.ok(await page.eval(`document.querySelector('h1').textContent.length > 0 && getComputedStyle(document.body).backgroundColor !== 'rgba(0, 0, 0, 0)'`), p);
      assert.deepEqual(await page.eval(NOJS_CLIPPED), [], `${p} at ${width}px`);
    }
    await closePage(page);
  }
  await main.close();
});

test('with JavaScript: the text timetable stays hidden, the board says where the data is from, #show- opens on that show', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${SLUG}/`);
  const st = await page.eval(() => ({
    nojs: document.documentElement.classList.contains('nojs'),
    list: getComputedStyle(document.getElementById('static')).display,
    under: !!document.querySelector('#board > :not(#grid)'),
  }));
  assert.equal(st.nojs, false);
  assert.equal(st.list, 'none');
  assert.equal(st.under, false, 'nothing under the timetable');
  await closePage(page);
  // From an artist page's 在時間表上看: day 2, the show on screen, and the address loses the #show- part.
  const target = schedule.find((s) => s.day === 2 && s.stage === EV.stages.at(-1).id);
  const p2 = await open(`${main.base}/${SLUG}/#show-${target.id}`);
  await p2.until((id) => {
    const b = document.querySelector(`.block[data-id="${id}"]`);
    if (!b || document.getElementById('day2').getAttribute('aria-pressed') !== 'true') return false;
    const r = b.getBoundingClientRect(); const br = document.getElementById('board').getBoundingClientRect();
    return r.left >= br.left && r.right <= br.right + 1 && r.top >= br.top && r.bottom <= br.bottom;
  }, { args: [target.id], ms: 4000 });
  assert.equal(await p2.eval('location.hash'), '');
  await closePage(p2);
  await main.close();
});

test('the service worker leaves the other pages alone: an artist page opens as itself, with its Markdown copy in the headers', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await chrome.newPage();
  await page.goto(`${main.base}/${SLUG}/`);
  await page.until(() => navigator.serviceWorker.controller !== null, { ms: 10000 });
  const slug = artists['拍謝少年'].slug;
  await page.goto(`${main.base}/${SLUG}/artists/${slug}/`);
  assert.equal(await page.eval(`document.querySelector('h1').textContent`), '拍謝少年');
  assert.equal(await page.eval(`!!document.getElementById('grid')`), false, 'not the app');
  const r = await fetch(`${main.base}/${SLUG}/artists/${slug}/`);
  assert.equal(r.headers.get('link'), '<index.md>; rel="alternate"; type="text/markdown"');
  const m = await fetch(`${main.base}/${SLUG}/artists/${slug}/index.md`);
  assert.match(m.headers.get('content-type'), /^text\/markdown/);
  assert.match(await m.text(), /^# 拍謝少年/);
  await closePage(page);
  await main.close();
});

test('an event waiting for its announcement: one page saying so, readable at 390 and 320 px, nothing from other sites', { skip: SKIP }, async () => {
  const main = await origin();
  for (const [width, theme] of [[390, 'dark'], [320, 'light']]) {
    const page = await chrome.newPage({ width, height: 844 });
    const urls = [];
    chrome.conn.listeners.add((m) => { if (m.sessionId === page.sessionId && m.method === 'Network.requestWillBeSent') urls.push(m.params.request.url); });
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await page.goto(`${main.base}/tbaexample`);
    assert.equal(await page.eval('location.pathname'), '/tbaexample/');
    assert.match(await page.eval('document.body.innerText'), /待官方資訊公布/);
    assert.deepEqual(await page.eval(NOJS_CLIPPED), [], `clipped at ${width}px`);
    assert.equal(await page.eval('navigator.serviceWorker.controller'), null);
    assert.deepEqual(foreignOf(urls, main.base), []);
    await closePage(page);
  }
  await main.close();
});

// The lineup is out, the timetable is not (megaport2027, "status": "lineup").
const LU_READY = () => document.querySelectorAll('.lu-tile').length > 0;
// megaport2027 with made-up acts added after the real ones, long enough for the search field.
const LONG_EXTRA = 18;
function longLineup(slug) {
  const e = lineupEvent();
  e.slug = slug;
  e.event = { ...e.event, slug, urls: { ...e.event.urls, site: `https://chiparashi.tw/${slug}/` } };
  e.lineup = [...e.lineup, ...Array.from({ length: LONG_EXTRA }, (_, i) => ({ name: `Test Act ${i + 1}`, page: `https://megaportfest.com/portfolio-item/test-act-${i + 1}/`, links: {}, added: '2026-11-01' }))];
  return e;
}
test('lineup page: the acts in the festival’s order; a tap or a long press opens the card with the festival’s links; readable at 390 and 320 px', { skip: SKIP }, async () => {
  const main = await origin();
  // In the page's order: the newest announcement first.
  const { artists } = lineupEvent();
  const lineup = lineupOrder(lineupEvent().lineup);
  const cardOpen = () => !document.getElementById('lpCard').hidden;
  for (const [width, theme] of [[390, 'dark'], [320, 'light']]) {
    const page = await chrome.newPage({ width, height: 844, touch: true });
    const urls = [];
    chrome.conn.listeners.add((m) => { if (m.sessionId === page.sessionId && m.method === 'Network.requestWillBeSent') urls.push(m.params.request.url); });
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await page.goto(`${main.base}/megaport2027`);
    await page.until(LU_READY);
    assert.equal(await page.eval('location.pathname'), '/megaport2027/');
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.lu-tile b')].map((b) => b.textContent)), lineup.map((a) => a.name));
    assert.deepEqual(await page.eval(NOJS_CLIPPED), [], `clipped at ${width}px`);
    // Lines break between words, never inside one: 我是機車少女 stays whole on its tile, and no footer link (隱私說明)
    // splits over two lines.
    const wraps = await page.eval(() => ({
      names: [...document.querySelectorAll('.lu-tile b, .lu-act h3')].every((b) => getComputedStyle(b).wordBreak === 'keep-all'),
      links: [...document.querySelectorAll('.lu-foot a')].map((a) => a.getClientRects().length),
    }));
    assert.deepEqual(wraps, { names: true, links: [1, 1, 1] }, `line breaks at ${width}px`);
    // A name where Chinese meets Latin letters (馬克SAVAGE.M) breaks there, not inside the Latin word.
    const split = await page.eval(() => [...document.querySelectorAll('.lu-tile b')].filter((b) => b.querySelector('wbr')).map((b) => {
      const r = document.createRange();
      r.selectNodeContents(b.lastChild);
      return [b.textContent, r.getClientRects().length];
    }));
    for (const [name, lines] of split) assert.equal(lines, 1, `${name}: its last word on one line at ${width}px`);
    // The search field only once the lineup is long (the build decides; tests/lineup.test.mjs checks both sides).
    assert.equal(await page.eval(`!!document.getElementById('luSearch')`), lineup.length >= LINEUP_SEARCH_MIN, `search with ${lineup.length} acts`);
    // The page itself scrolls (no box inside it), so on a phone the acts run on under Safari's own bars instead of
    // stopping at a straight edge above them. No visible bar; every card, its border and its focus ring (2 px out,
    // 2 px wide) inside the screen.
    const edges = await page.eval(() => {
      const lu = document.getElementById('lineup');
      const se = document.scrollingElement;
      const cards = [...document.querySelectorAll('.lu-demo, .lu-tile')].map((c) => c.getBoundingClientRect());
      return { page: se.scrollHeight > se.clientHeight, box: lu.scrollHeight > lu.clientHeight + 1 || getComputedStyle(lu).overflowY !== 'visible', bar: getComputedStyle(document.documentElement).scrollbarWidth, inside: cards.every((r) => r.left - 4 >= 0 && r.right + 4 <= innerWidth) };
    });
    assert.deepEqual(edges, { page: true, box: false, bar: 'none', inside: true }, `scrolling at ${width}px`);
    assert.match(await page.eval(() => getComputedStyle(document.body).backgroundRepeat), /^no-repeat(, no-repeat)*$/, 'the glow behind the page spreads once over it, not once a screen');
    // No straight edge under the header: it is see-through, and the page behind it is one plain colour.
    assert.equal(await page.eval(() => getComputedStyle(document.querySelector('.lu-app > .top')).backgroundColor), 'rgba(0, 0, 0, 0)', 'the header is see-through');
    assert.doesNotMatch(await page.eval(() => getComputedStyle(document.body).backgroundImage), /radial-gradient/, 'no glow');
    assert.equal(await page.eval(`document.getElementById('luDisclaimer').textContent`), '這是非官方的排團工具。');
    // The intros after the acts are for readers without JavaScript; here each act opens its card instead.
    assert.equal(await page.eval(() => getComputedStyle(document.getElementById('luAbout')).display), 'none');
    // A long press or a drag never picks up text: nothing on the page can be selected or copied.
    assert.deepEqual(await page.eval(() => ['.lu-title', '.lu-sub', '.lu-demo-title', '.lu-feats li', '.lu-demo-btn', '.lu-intro', '.lu-tile b', '#luDisclaimer', '#luSource'].map((q) => getComputedStyle(document.querySelector(q)).userSelect)), Array(9).fill('none'));
    // Header buttons: 44 pt touch targets.
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.top .hdr-btn')].map((b) => [b.offsetWidth, b.offsetHeight])), [[44, 44], [44, 44]]);
    // A tap: one card with the act's intro, and the links the festival lists as a row of round buttons, in its order.
    const i = lineup.findIndex((a) => Object.keys(a.links).length >= 4 && artists[a.name]?.bio);
    const a = lineup[i];
    await page.tap(`.lu-tile[data-i="${i}"] b`);
    await page.until(cardOpen);
    const card = await page.eval(() => ({
      head: document.querySelector('#lpCard .lu-tba').textContent,
      name: document.getElementById('lpName').textContent,
      links: [...document.querySelectorAll('#lpCard .lu-links a')].map((x) => x.getAttribute('href')),
      rows: [...document.querySelectorAll('#lpCard .lu-links a')].map((x) => x.offsetHeight >= 44),
      bio: document.querySelector('#lpCard .lu-bio').textContent,
      src: document.querySelector('#lpCard .lp-src a').getAttribute('href'),
    }));
    assert.deepEqual(card, { head: '舞台和時間待公布', name: a.name, links: Object.values(a.links), rows: Object.values(a.links).map(() => true), bio: artists[a.name].bio, src: artists[a.name].sources[0] });
    assert.equal(await page.eval(() => getComputedStyle(document.getElementById('lpName')).wordBreak), 'keep-all', 'the card’s name breaks between words too');
    // The card, links included, fits on the screen.
    await page.eval(CARD_IN);
    const fit = await page.eval(() => { const r = document.getElementById('lpCard').getBoundingClientRect(); const l = document.querySelector('#lpCard .lu-links').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && l.bottom <= r.bottom; });
    assert.ok(fit, `card on screen at ${width}px`);
    // The links spread evenly across the card: every button in a row is as wide as the others in that row.
    const rows = await page.eval(() => {
      const byTop = {};
      for (const x of document.querySelectorAll('#lpCard .lu-links a')) (byTop[x.offsetTop] ||= []).push(x.offsetWidth);
      return Object.values(byTop);
    });
    for (const r of rows) assert.ok(Math.max(...r) - Math.min(...r) <= 1, `even links in a row: ${r}`);
    assert.ok(rows[0].length >= Math.min(3, Object.keys(a.links).length), `at least 3 links on the first row at ${width}px`);
    assert.deepEqual(await page.eval(NOJS_CLIPPED), [], `card clipped at ${width}px`);
    await page.eval(() => document.getElementById('lpBackdrop').click());
    await page.until(() => document.getElementById('lpCard').hidden);
    // Back on the act it came from, without a focus ring after a tap.
    assert.deepEqual(await page.eval((n) => { const t = document.querySelector(`.lu-tile[data-i="${n}"]`); return [document.activeElement === t.querySelector('.lu-open'), getComputedStyle(t).outlineStyle]; }, i), [true, 'none']);
    // A long press opens it too; an act without an intro says so.
    // (An act without an intro: the long lineup's made-up acts, in the test after this one.)
    const j = Math.max(0, lineup.findIndex((x) => !artists[x.name]?.bio));
    await page.longPress(`.lu-tile[data-i="${j}"] b`);
    await page.until(cardOpen);
    assert.equal(await page.eval(`document.getElementById('lpName').textContent`), lineup[j].name);
    if (!artists[lineup[j].name]?.bio) assert.match(await page.eval(`document.getElementById('lpCard').textContent`), /目前沒有找到可靠的介紹資料/);
    // Offline like the planner: the page registers the same service worker.
    await page.until(() => navigator.serviceWorker.getRegistration().then((r) => !!r && /\/megaport2027\/sw\.js$/.test((r.active || r.waiting || r.installing).scriptURL)));
    assert.deepEqual(foreignOf(urls, main.base), []);
    await closePage(page);
  }
  // English, with the planner's own key: official English names, the card in English. The theme button flips and keeps it.
  const en = await open(`${main.base}/megaport2027/`, { seed: { 'fp:megaport2027:lang': 'en' }, ready: LU_READY });
  assert.equal(await en.eval(`document.querySelector('.lu-tile b').textContent`), lineup[0].en || lineup[0].name);
  assert.equal(await en.eval(`document.getElementById('luTitle').textContent`), 'Lineup so far');
  assert.match(await en.eval(`document.getElementById('luSub').textContent`), /^\d+ acts · updated \d{4}-\d{2}-\d{2}$/);
  assert.equal(await en.eval(`document.documentElement.lang`), 'en');
  await en.tap('.lu-tile[data-i="0"] b');
  await en.until(cardOpen);
  assert.equal(await en.eval(`document.querySelector('#lpCard .lu-tba').textContent`), 'Stage and time TBA');
  assert.equal(await en.eval(`document.querySelector('#lpCard .lu-links').getAttribute('aria-label')`), 'Official links');
  // A real Esc key (a script-made key event doesn't count as using the keyboard).
  for (const type of ['keyDown', 'keyUp']) await en.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await en.until(() => document.getElementById('lpCard').hidden);
  // Closed from the keyboard: the act it came from shows where focus is.
  assert.notEqual(await en.eval(() => getComputedStyle(document.activeElement.closest('.lu-tile')).outlineStyle), 'none');
  const bg = () => getComputedStyle(document.body).backgroundColor;
  const before = await en.eval(bg);
  await en.tap('#themeBtn');
  assert.notEqual(await en.eval(bg), before);
  assert.ok(['light', 'dark', 'system'].includes(await en.eval(`localStorage.getItem('fp:megaport2027:theme')`)));
  // An act with an intro and its own site: the card's source line and the site's button read in English too.
  const k = lineup.findIndex((x) => x.links.official && artists[x.name]?.bio);
  await en.tap(`.lu-tile[data-i="${k}"] b`);
  await en.until(cardOpen);
  assert.deepEqual(await en.eval((u) => [document.querySelector('#lpCard .lp-src span').textContent, [...document.querySelectorAll('#lpCard .lu-links a')].find((x) => x.getAttribute('href') === u).textContent], lineup[k].links.official), ['Sources: ', 'Website']);
  await closePage(en);
  await main.close();
});

test('lineup page without JavaScript: the acts, then each act’s intro, sources and links to read; its Markdown copy in the headers', { skip: SKIP }, async () => {
  const main = await origin();
  // In the page's order: the newest announcement first.
  const { artists } = lineupEvent();
  const lineup = lineupOrder(lineupEvent().lineup);
  for (const width of [390, 320]) {
    const page = await chrome.newPage({ width, height: 844 });
    await page.send('Emulation.setScriptExecutionDisabled', { value: true });
    await page.goto(`${main.base}/megaport2027/`);
    const seen = await page.eval(() => ({
      about: getComputedStyle(document.getElementById('luAbout')).display,
      // The name, without the English one after it.
      acts: [...document.querySelectorAll('.lu-act h3')].map((h) => [...h.childNodes].filter((n) => n.nodeName !== 'SPAN').map((n) => n.textContent).join('')),
      bios: [...document.querySelectorAll('.lu-act .lu-bio')].map((p) => p.textContent),
      links: [...document.querySelectorAll('.lu-act-links a')].map((a) => a.getAttribute('href')),
      want: [...document.querySelectorAll('.lu-want')].every((b) => b.offsetParent === null),
      claude: document.querySelector('.lu-foot a[href="/claude/"]')?.textContent,
    }));
    assert.deepEqual(seen, {
      about: 'flex',
      acts: lineup.map((a) => a.name),
      bios: lineup.map((a) => artists[a.name]?.bio).filter(Boolean),
      links: lineup.flatMap((a) => Object.values(a.links)),
      want: true,
      claude: '用 Claude 做你自己的排團工具',
    });
    assert.deepEqual(await page.eval(NOJS_CLIPPED), [], `at ${width}px`);
    await closePage(page);
  }
  const r = await fetch(`${main.base}/megaport2027/`);
  assert.equal(r.headers.get('link'), '<index.md>; rel="alternate"; type="text/markdown"');
  const m = await fetch(`${main.base}/megaport2027/index.md`);
  assert.match(m.headers.get('content-type'), /^text\/markdown/);
  assert.match(await m.text(), /^# 大港開唱 2027 陣容・排團工具\n/);
  await main.close();
});

test('a long lineup gets search at the bottom: Chinese or English names, a line when nothing matches, the last act clear of the field', { skip: SKIP }, async () => {
  const main = await origin();
  const total = lineupEvent().lineup.length + LONG_EXTRA;
  const page = await open(`${main.base}/lineuplong/`, { ready: LU_READY });
  const shown = () => [...document.querySelectorAll('.lu-tile')].filter((li) => !li.hidden).map((li) => li.querySelector('b').textContent);
  const query = (q) => page.eval((v) => { const s = document.getElementById('luSearch'); s.value = v; s.dispatchEvent(new Event('input')); }, q);
  assert.equal((await page.eval(shown)).length, total);
  assert.notEqual(await page.eval(() => getComputedStyle(document.getElementById('luSearch')).userSelect), 'none', 'the search field still takes typing');
  await query('oral');
  assert.deepEqual(await page.eval(shown), ['THE ORAL CIGARETTES']);
  await query('Chris');
  assert.deepEqual(await page.eval(shown), ['洪榮宏'], 'by the English name');
  await query('洪');
  assert.deepEqual(await page.eval(shown), ['洪榮宏']);
  await query('zzz');
  assert.deepEqual(await page.eval(shown), []);
  assert.match(await page.eval(`document.getElementById('luEmpty').hidden ? '' : document.getElementById('luEmpty').textContent`), /找不到「zzz」/);
  await query('');
  assert.equal((await page.eval(shown)).length, total);
  assert.equal(await page.eval(`document.getElementById('luEmpty').hidden`), true);
  // Scrolled to the end, the last act sits above the field.
  const clear = () => { const se = document.scrollingElement; se.scrollTop = se.scrollHeight; const last = [...document.querySelectorAll('.lu-tile')].at(-1).getBoundingClientRect(); const dock = document.getElementById('luDock').getBoundingClientRect(); return last.bottom <= dock.top; };
  assert.ok(await page.eval(clear), 'last act not under the search field');
  assert.deepEqual(await page.eval(NOJS_CLIPPED), []);
  // A 想看 mark adds its count above the field: both in the thumb's reach, neither over the other, the acts clear of both.
  await page.tap('.lu-tile[data-i="0"] .lu-want');
  await page.until(() => !document.getElementById('luBar').hidden);
  const stack = await page.eval(() => { const b = document.getElementById('luBar').getBoundingClientRect(); const f = document.querySelector('.lu-search').getBoundingClientRect(); return [b.bottom <= f.top, f.bottom <= innerHeight, b.height > 0]; });
  assert.deepEqual(stack, [true, true, true]);
  await page.until(clear);
  assert.deepEqual(await page.eval(NOJS_CLIPPED), []);
  // Typing: the field alone above the keyboard.
  await page.eval(() => document.getElementById('luSearch').focus());
  assert.equal(await page.eval(() => getComputedStyle(document.getElementById('luBar')).display), 'none');
  await page.eval(() => document.getElementById('luSearch').blur());
  // An act without an intro says so (the made-up acts come last: announced earliest).
  await page.eval((n) => document.querySelector(`.lu-tile[data-i="${n}"]`).scrollIntoView({ block: 'center' }), total - 1);
  await page.tap(`.lu-tile[data-i="${total - 1}"] b`);
  await page.until(() => !document.getElementById('lpCard').hidden);
  assert.deepEqual(await page.eval(() => [document.getElementById('lpName').textContent, document.querySelector('#lpCard .lp-none')?.textContent]), [`Test Act ${LONG_EXTRA}`, '目前沒有找到可靠的介紹資料。']);
  await closePage(page);
  await main.close();
});

test('想看: a button on each act marks it, the count sits at the bottom, kept on this device; a mark is not a tap on the act', { skip: SKIP }, async () => {
  const main = await origin();
  const { event: ev } = lineupEvent();
  const lineup = lineupOrder(lineupEvent().lineup);
  const demoEv = loadEvent(ev.demo).event;
  const last = lineup.length - 1;
  const page = await open(`${main.base}/megaport2027/`, { ready: LU_READY, width: 320, theme: 'light' });
  const state = () => ({
    pressed: [...document.querySelectorAll('.lu-want')].map((b) => b.getAttribute('aria-pressed') === 'true'),
    shown: [...document.querySelectorAll('.lu-want')].every((b) => !b.hidden && b.offsetHeight >= 32),
    bar: document.getElementById('luBar').hidden ? '' : document.getElementById('luBar').textContent,
    intro: document.getElementById('luIntro').hidden ? '' : document.getElementById('luIntro').textContent,
    ids: JSON.parse(localStorage.getItem('fp:megaport2027:want') || '{"ids":[]}').ids,
    card: !document.getElementById('lpCard').hidden,
  });
  assert.deepEqual(await page.eval(state), { pressed: lineup.map(() => false), shown: true, bar: '', intro: '先標想看的演出，時間表公布後會自動加進「我的」。', ids: [], card: false });
  await page.tap('.lu-tile[data-i="1"] .lu-want');
  await page.until(() => !document.getElementById('luBar').hidden);
  await page.tap(`.lu-tile[data-i="${last}"] .lu-want`);
  await page.until(() => /2/.test(document.getElementById('luBar').textContent));
  let s = await page.eval(state);
  assert.equal(s.card, false, 'marking does not open the card');
  assert.deepEqual(s.pressed, lineup.map((_, i) => i === 1 || i === last));
  assert.equal(s.bar, '已標 2 組想看時間表公布後自動加進「我的」');
  assert.deepEqual(s.ids, [lineupId(lineup[1].page), lineupId(lineup[last].page)], 'kept by the act’s id, in the order marked');
  // The pill is smaller than 44 pt; its touch area is not.
  const hit = await page.eval(() => {
    const b = document.querySelector('.lu-tile[data-i="0"] .lu-want');
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    const at = (y) => document.elementFromPoint(r.left + r.width / 2, y)?.closest('.lu-want') === b;
    return [at(r.top - 3), at(r.bottom + 3)];
  });
  assert.deepEqual(hit, [true, true]);
  // Scrolled to the end, the last act sits above the count; nothing cut off at 320 px.
  assert.ok(await page.eval(() => { const se = document.scrollingElement; se.scrollTop = se.scrollHeight; return [...document.querySelectorAll('.lu-tile')].at(-1).getBoundingClientRect().bottom <= document.getElementById('luBar').getBoundingClientRect().top; }));
  assert.deepEqual(await page.eval(NOJS_CLIPPED), []);
  // Kept on this device: a reload shows the same marks; a second tap takes one off; none left, no count.
  await page.reload();
  await page.until(LU_READY);
  s = await page.eval(state);
  assert.deepEqual(s.pressed, lineup.map((_, i) => i === 1 || i === last));
  await page.tap('.lu-tile[data-i="1"] .lu-want');
  await page.until(() => /1/.test(document.getElementById('luBar').textContent));
  assert.deepEqual((await page.eval(state)).ids, [lineupId(lineup[last].page)]);
  await page.tap(`.lu-tile[data-i="${last}"] .lu-want`);
  await page.until(() => document.getElementById('luBar').hidden);
  // The card on top: the demo event's link, a 44 pt button, and the picture for the theme on screen.
  const shot = () => [...document.querySelectorAll('.lu-demo img')].filter((i) => getComputedStyle(i).display !== 'none').map((i) => [i.className, i.complete && i.naturalWidth > 0]);
  await page.eval(() => window.scrollTo(0, 0));
  await page.until(() => [...document.querySelectorAll('.lu-demo img')].some((i) => getComputedStyle(i).display !== 'none' && i.complete && i.naturalWidth > 0));
  assert.deepEqual(await page.eval(shot), [['lu-shot-light', true]]);
  const btn = await page.eval(() => { const a = document.getElementById('luDemoBtn'); return [a.getAttribute('href'), a.textContent, a.offsetHeight >= 44]; });
  assert.deepEqual(btn, [`/${ev.demo}/?try`, `用${demoEv.name}${/[A-Za-z0-9]$/.test(demoEv.name) ? " " : ""}試玩`, true]);
  await page.tap('#themeBtn');
  await page.until(() => [...document.querySelectorAll('.lu-demo img')].some((i) => i.className === 'lu-shot-dark' && getComputedStyle(i).display !== 'none' && i.complete && i.naturalWidth > 0));
  assert.deepEqual(await page.eval(shot), [['lu-shot-dark', true]]);
  await closePage(page);
  // English: the card, the line, the buttons and the count.
  const en = await open(`${main.base}/megaport2027/`, { seed: { 'fp:megaport2027:lang': 'en' }, ready: LU_READY, width: 320 });
  const words = await en.eval(() => ({
    title: document.getElementById('luDemoTitle').textContent,
    btn: document.getElementById('luDemoBtn').textContent,
    intro: document.getElementById('luIntro').textContent,
    want: document.querySelector('.lu-tile[data-i="0"] .lu-want').textContent,
    label: document.querySelector('.lu-tile[data-i="0"] .lu-want').getAttribute('aria-label'),
    alt: document.querySelector('.lu-demo img').alt,
    disclaimer: document.getElementById('luDisclaimer').textContent,
  }));
  assert.deepEqual(words, {
    title: 'What it does once the timetable is out', btn: `Try it with ${demoEv.nameEn}`,
    intro: 'Mark the acts you want to see. They go into your picks when the timetable is out.',
    want: 'Want', label: `Want to see ${lineup[0].en || lineup[0].name}`, alt: `The ${demoEv.nameEn} planner’s timetable`,
    disclaimer: 'This is an unofficial planner.',
  });
  await en.tap('.lu-tile[data-i="0"] .lu-want');
  await en.until(() => !document.getElementById('luBar').hidden);
  assert.equal(await en.eval(`document.getElementById('luBar').textContent`), '1 markedThey go into your picks when the timetable is out');
  assert.deepEqual(await en.eval(NOJS_CLIPPED), []);
  await closePage(en);
  await main.close();
});

test('想看 on an iPhone in Safari: the day’s first mark asks to add the page to the Home Screen first; not on a computer or in the app', { skip: SKIP }, async () => {
  const main = await origin();
  // onboard: true leaves today's add-to-Home-Screen count empty (other tests start with it used up).
  const page = await open(`${main.base}/megaport2027/`, { ready: LU_READY, ua: UA.iphone, onboard: true });
  await page.tap('.lu-tile[data-i="0"] .lu-want');
  await page.until(() => !document.getElementById('lpCard').hidden);
  const card = await page.eval(() => ({
    title: document.getElementById('lpName').textContent,
    steps: document.querySelectorAll('#lpCard .a2hs-step img').length,
    marked: document.querySelector('.lu-tile[data-i="0"] .lu-want').getAttribute('aria-pressed'),
    ok: [document.querySelector('#lpCard .lu-ok').textContent, document.querySelector('#lpCard .lu-ok').getAttribute('aria-label')],
  }));
  assert.deepEqual(card, { title: '先加主畫面再標想看！', steps: 5, marked: 'true', ok: ['下一步', null] });
  // Centred, like the planner's walkthrough card.
  assert.deepEqual(await page.eval(() => ['#lpName', '.lu-a2hs-desc', '.a2hs-old'].map((s) => getComputedStyle(document.querySelector(`#lpCard ${s}`)).textAlign)), ['center', 'center', 'center']);
  await page.until(() => [...document.querySelectorAll('#lpCard .a2hs-step img')].every((i) => i.complete && i.naturalWidth > 0));
  await page.eval(CARD_IN);
  assert.ok(await page.eval(() => { const r = document.getElementById('lpCard').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'the card fits on the screen');
  // Safari's steps scroll sideways inside the card (the next pictures wait off to the right on purpose): the first
  // fits, and with the row set aside nothing else is cut off.
  assert.ok(await page.eval(() => { const c = document.getElementById('lpCard').getBoundingClientRect(); const f = document.querySelector('#lpCard .a2hs-step').getBoundingClientRect(); return f.left >= c.left && f.right <= c.right; }), 'the first step fits');
  await page.eval(() => { document.querySelector('#lpCard .a2hs-track').hidden = true; });
  assert.deepEqual(await page.eval(NOJS_CLIPPED), []);
  await page.eval(() => { document.querySelector('#lpCard .a2hs-track').hidden = false; });
  for (let i = 1; i < 5; i += 1) {
    await page.tap('#lpCard .lu-ok');
    await page.until((n) => document.querySelectorAll('#lpCard .a2hs-dots i')[n].classList.contains('on'), { args: [i] });
  }
  await sleep(700);
  assert.equal(await page.eval(() => document.querySelector('#lpCard .lu-ok').textContent), '知道了');
  await page.tap('#lpCard .lu-ok');
  await page.until(() => document.getElementById('lpCard').hidden);
  // Once a day: the next mark only marks.
  await page.tap('.lu-tile[data-i="1"] .lu-want');
  await page.until(() => /2/.test(document.getElementById('luBar').textContent));
  await sleep(300);
  assert.equal(await page.eval(`document.getElementById('lpCard').hidden`), true, 'not twice in a day');
  await closePage(page);
  // A computer and the Home Screen app keep their marks where they'll be used: no card.
  for (const opts of [{ mobile: false, onboard: true }, { ua: UA.iphone, standalone: true, onboard: true }]) {
    const other = await origin();
    const p = await open(`${other.base}/megaport2027/`, { ready: LU_READY, ...opts });
    await p.tap('.lu-tile[data-i="0"] .lu-want');
    await p.until(() => !document.getElementById('luBar').hidden);
    await sleep(300);
    assert.equal(await p.eval(`document.getElementById('lpCard').hidden`), true, JSON.stringify(opts));
    await closePage(p);
  }
  await main.close();
});

test('the Home Screen card fits a short screen with 👌 in sight; on an iPhone Duo the steps are in words, starting from pressing and holding the address', { skip: SKIP }, async () => {
  const fits = () => {
    const card = document.getElementById('lpCard').getBoundingClientRect();
    const ok = document.querySelector('#lpCard .lu-ok').getBoundingClientRect();
    return { card: card.top >= 0 && card.bottom <= innerHeight, ok: ok.top >= card.top && ok.bottom <= card.bottom && ok.bottom <= innerHeight, scroll: document.getElementById('lpCard').scrollHeight <= document.getElementById('lpCard').clientHeight + 1 };
  };
  // A short page (Safari's own bars take the rest): the pictures shrink, the whole card fits, 👌 included. A phone on
  // its side is shorter than the card can get: 👌 stays in sight at its foot and the rest scrolls.
  for (const [width, height, whole] of [[382, 580, true], [667, 320, false]]) {
    const srv = await origin();
    const page = await open(`${srv.base}/megaport2027/`, { ready: LU_READY, ua: UA.iphone, onboard: true, width, height });
    await page.tap('.lu-tile[data-i="0"] .lu-want');
    await page.until(() => !document.getElementById('lpCard').hidden);
    await page.until(() => [...document.querySelectorAll('#lpCard .a2hs-step img')].every((i) => i.complete && i.naturalWidth > 0));
    await page.eval(CARD_IN);
    assert.deepEqual(await page.eval(fits), { card: true, ok: true, scroll: whole }, `${width}×${height}`);
    await closePage(page);
  }
  // iPhone Duo: its screen reports 466 × 678 points whichever screen is lit. The iPhone-shaped pictures don't fit it,
  // so the steps are words instead, the first one the same as on every iPhone: press and hold the address.
  const srv = await origin();
  const duo = await chrome.newPage({ width: 951, height: 537, touch: true });
  await duo.send('Emulation.setDeviceMetricsOverride', { width: 951, height: 537, deviceScaleFactor: 3, mobile: true, screenWidth: 466, screenHeight: 678 });
  await duo.send('Emulation.setUserAgentOverride', { userAgent: UA.iphone[0], platform: UA.iphone[1] });
  await duo.goto(`${srv.base}/megaport2027/`);
  await duo.until(LU_READY);
  await duo.tap('.lu-tile[data-i="0"] .lu-want');
  await duo.until(() => !document.getElementById('lpCard').hidden);
  const steps = await duo.eval(() => ({
    pictures: document.querySelectorAll('#lpCard .a2hs-step').length,
    say: [...document.querySelectorAll('#lpCard .a2hs-list li')].map((li) => li.textContent),
  }));
  assert.deepEqual(steps, { pictures: 0, say: ['1長按網址', '2點「分享」', '3點「檢視較多」', '4點「加入主畫面」', '5點「加入」（網頁 App 保持開著）'] });
  await duo.eval(CARD_IN);
  assert.deepEqual(await duo.eval(fits), { card: true, ok: true, scroll: true });
  assert.deepEqual(await duo.eval(NOJS_CLIPPED), []);
  await closePage(duo);
});

test('想看 marks join the picks once the timetable is out: once, with a line saying how many', { skip: SKIP }, async () => {
  const main = await origin();
  const { ids } = plannerWithLineup('wantexample');
  const want = JSON.stringify({ v: 1, ids: ['fire-ex', 'linked', 'gone'] });
  const page = await open(`${main.base}/wantexample/`, { seed: { 'fp:wantexample:onboard': '1', 'fp:wantexample:install-hint': FULL, 'fp:wantexample:want': want } });
  await page.until(() => document.getElementById('toast').classList.contains('show'));
  assert.equal(await page.eval(`document.getElementById('toast').textContent`), '已把 2 組想看排進「我的」');
  const picks = () => JSON.parse(localStorage.getItem('fp:wantexample:picks') || '{"picks":[]}').picks.sort();
  assert.deepEqual(await page.eval(picks), [ids.fire, ids.linked].sort());
  assert.equal(await page.eval(`localStorage.getItem('fp:wantexample:want-moved')`), '1');
  assert.ok(await page.eval((id) => document.querySelector(`#grid .block[data-id="${id}"]`).classList.contains('sel'), ids.fire), 'marked on the board');
  // Once: a pick taken off stays off after a reload, and no line again.
  await page.eval((id) => localStorage.setItem('fp:wantexample:picks', JSON.stringify({ v: 1, picks: [id], prefs: [], t: Date.now() })), ids.fire);
  await page.reload();
  await page.until(() => document.querySelectorAll('#grid .block').length > 0);
  await sleep(300);
  assert.equal(await page.eval(`document.getElementById('toast').classList.contains('show')`), false);
  assert.deepEqual(await page.eval(picks), [ids.fire]);
  await closePage(page);
  await main.close();
});

test('lineup page: offline after the first visit, at once on a network that never answers, the 想看 marks kept', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'lu-offline');
  process.env.FP_BUILD = 'e2e-lu1';
  try { buildEvent(lineupEvent(), { out: root, artifactOut: path.join(tmp, 'lu-offline-art') }); } finally { delete process.env.FP_BUILD; }
  const srv = await serve({ root, port: 0 });
  servers.push(srv); // closed after the tests even if this one fails before going offline
  const base = `http://127.0.0.1:${srv.port}`;
  const want = JSON.stringify({ v: 1, ids: ['fire-ex'] });
  const page = await open(`${base}/megaport2027/`, { ready: LU_READY, seed: { 'fp:megaport2027:want': want } });
  await page.until(() => navigator.serviceWorker.controller !== null, { ms: 10000 });
  await page.until(async () => (await caches.keys()).includes('fp-megaport2027-e2e-lu1'));
  await srv.close(); // the network is gone
  await page.reload();
  await page.until(LU_READY);
  const kept = () => ({ build: document.querySelector('meta[name="fp-build"]').content, want: localStorage.getItem('fp:megaport2027:want') });
  assert.deepEqual(await page.eval(kept), { build: 'e2e-lu1', want });
  // The pictures on the page and in the add-to-home-screen card come from the phone too.
  assert.deepEqual(await page.eval(() => Promise.all(['demo-light.webp', 'demo-dark.webp', 'a2hs/step1.webp', 'a2hs/step5.webp', 'icon-192.png', 'manifest.webmanifest'].map((u) => fetch(u).then((r) => r.ok, () => false)))), [true, true, true, true, true, true]);
  const air = await silentNetwork(srv.port);
  try {
    const ms = await timeToShow(page, `${base}/megaport2027/`, () => location.pathname === '/megaport2027/' && document.querySelectorAll('.lu-tile').length > 0);
    assert.ok(ms < 1500, `the lineup page took ${ms} ms to show`);
  } finally {
    await air.close();
    await closePage(page);
  }
});

test('the planner replacing the lineup page takes over on the phone by itself and clears the lineup page’s offline copy', { skip: SKIP }, async () => {
  const slug = 'swapexample';
  const lineupEv = longLineup(slug);
  const { e: plannerEv } = plannerWithLineup(slug);
  const root = path.join(tmp, 'swap');
  const art = path.join(tmp, 'swap-art');
  const as = (buildId, ev) => { process.env.FP_BUILD = buildId; try { buildEvent(ev, { out: root, artifactOut: art }); } finally { delete process.env.FP_BUILD; } };
  as('e2e-lu', lineupEv);
  const srv = await serve({ root, port: 0 });
  const base = `http://127.0.0.1:${srv.port}`;
  try {
    const page = await open(`${base}/${slug}/`, { ready: LU_READY, seed: { [`fp:${slug}:onboard`]: '1', [`fp:${slug}:install-hint`]: FULL } });
    await page.until(() => navigator.serviceWorker.controller !== null, { ms: 10000 });
    await page.until(async (s) => (await caches.keys()).includes(`fp-${s}-e2e-lu`), { args: [slug] });
    // The timetable is out: the same address becomes the planner. Opening it again shows the phone's lineup page
    // first, the planner downloads, and since nothing was touched it switches in at once.
    as('e2e-pl', plannerEv);
    await page.reload();
    await page.until(() => document.querySelectorAll('#grid .block').length > 0 && FP_EVENT.build === 'e2e-pl', { ms: 15000 });
    assert.equal(await page.eval((s) => caches.keys().then((k) => k.filter((x) => x.startsWith(`fp-${s}-`)).join()), slug), `fp-${slug}-e2e-pl`, 'the lineup page’s copy is gone');
    await closePage(page);
  } finally {
    await srv.close();
  }
});

test('the 浪人祭 wordmark is two-tone in both themes: gold over 鯤鯓 red in dark, 鯤鯓 red over sunset gold in light', { skip: SKIP }, async () => {
  const k = EV.stages.find((s) => s.id === 'K').color;
  const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
  for (const [theme, text, shadow] of [['dark', EV.theme.dark.brand, k.dark], ['light', k.light, '#E8B23A']]) {
    const srv = await origin();
    const page = await open(`${srv.base}/${SLUG}/`, { theme });
    const w = await page.eval(() => { const cs = getComputedStyle(document.querySelector('.wordmark')); return { color: cs.color, shadow: cs.textShadow }; });
    assert.equal(w.color, rgb(text), `${theme}: letters`);
    assert.ok(w.shadow.startsWith(rgb(shadow)), `${theme}: the colour underneath (${w.shadow})`);
    await closePage(page);
  }
});

test('a sheet can be pulled down to close, like on iPhone; a short pull springs back', { skip: SKIP }, async () => {
  const srv = await origin();
  const page = await open(`${srv.base}/${SLUG}/`);
  await page.tap('#tabMine');
  await page.until(() => document.getElementById('aboutBtn'));
  await page.tap('#aboutBtn');
  await page.until(() => !document.getElementById('sheet').hidden);
  await sleep(300);
  const pull = async (dy) => {
    const { x, y } = await page.center('#sheet .grab');
    await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 6; i++) { await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (dy * i) / 6 }] }); await sleep(16); }
    await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(400);
  };
  await pull(40);
  assert.equal(await page.eval(() => document.getElementById('sheet').hidden), false, 'a short pull springs back');
  await pull(220);
  assert.equal(await page.eval(() => document.getElementById('sheet').hidden), true, 'a long pull closes it');
  await closePage(page);
});

test('a long sheet opens at its top: the 關於 sheet starts at its title, not at the 完成 button', { skip: SKIP }, async () => {
  const srv = await origin();
  const page = await open(`${srv.base}/${SLUG}/`);
  await page.tap('#tabMine');
  await page.until(() => document.getElementById('aboutBtn'));
  await page.tap('#aboutBtn');
  await page.until(() => !document.getElementById('sheet').hidden);
  await sleep(300);
  const s = await page.eval(() => {
    const sh = document.getElementById('sheet');
    const t = sh.querySelector('h2').getBoundingClientRect();
    const r = sh.getBoundingClientRect();
    return { long: sh.scrollHeight > sh.clientHeight + 40, top: sh.scrollTop, titleShown: t.top >= r.top - 1 && t.bottom <= r.bottom, focusInSheet: sh.contains(document.activeElement) };
  });
  assert.ok(s.long, 'the 關於 sheet is taller than the screen, so this test means something');
  assert.deepEqual({ top: s.top, titleShown: s.titleShown }, { top: 0, titleShown: true });
  assert.ok(s.focusInSheet, 'keyboard focus still moves into the sheet');
  await closePage(page);
});

test('我的 footer: 關於・自己做一個 and 隱私說明 side by side; the 關於 sheet shows the features and questions, in Chinese and English', { skip: SKIP }, async () => {
  const main = await origin();
  for (const [slug, lng, width] of [[SLUG, 'zh', 390], [SLUG, 'zh', 320], [MP, 'en', 320]]) {
    const page = await chrome.newPage({ width, height: 844 });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `${SEEN} try { localStorage.setItem('fp:${slug}:lang', '${lng}'); } catch (e) {}` });
    await page.goto(`${main.base}/${slug}/`);
    await page.until(() => document.querySelectorAll('#grid .block').length > 0);
    await page.tap('#tabMine');
    await page.until(() => document.getElementById('aboutBtn'));
    const foot = await page.eval(() => {
      const about = document.getElementById('aboutBtn').getBoundingClientRect();
      const priv = document.getElementById('privacyBtn');
      const r = priv.getBoundingClientRect();
      return { text: priv.textContent, tag: priv.tagName, sameRow: Math.abs(r.top - about.top) < 4, sameLook: getComputedStyle(priv).fontSize === getComputedStyle(document.getElementById('aboutBtn')).fontSize };
    });
    assert.deepEqual(foot, { text: lng === 'en' ? 'Privacy' : '隱私說明', tag: 'BUTTON', sameRow: true, sameLook: true }, `${slug} ${lng} ${width}px`);
    // 隱私說明 opens in a sheet like 關於, not a new page; in English, the English summary only.
    await page.tap('#privacyBtn');
    await page.until(() => !document.getElementById('sheet').hidden && document.querySelector('#sheet .pv'));
    const pv = await page.eval(() => ({ path: location.pathname, title: document.getElementById('sheetTitle').textContent, text: document.querySelector('#sheet .pv').textContent, out: [...document.querySelectorAll('#sheet .pv a[href^="http"]')].every((a) => a.target === '_blank') }));
    assert.equal(pv.path, `/${slug}/`, 'still in the planner');
    assert.equal(pv.title, lng === 'en' ? 'Privacy' : '隱私說明');
    assert.match(pv.text, lng === 'en' ? /collect no personal data/ : /不蒐集的東西/);
    if (lng === 'en') assert.doesNotMatch(pv.text, /[一-鿿]/);
    assert.ok(pv.out, 'links open in a new tab');
    await page.tap('#sheet [data-act="close"]');
    await page.until(() => document.getElementById('sheet').hidden);
    await page.tap('#aboutBtn');
    await page.until(() => document.querySelector('.about-faq'));
    const sheet = await page.eval(() => ({
      feats: [...document.querySelectorAll('.about-feats b')].map((b) => b.textContent),
      q: [...document.querySelectorAll('.about-faq h3')].map((h) => h.textContent),
      wide: [...document.querySelectorAll('.sheet *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).map((el) => el.tagName),
    }));
    assert.deepEqual(sheet.feats, lng === 'en' ? ['Works offline', 'No sign-up, no personal data'] : ['離線可用', '不用註冊、不蒐集個資']);
    assert.equal(sheet.q.length, 3);
    assert.equal(sheet.q[0], lng === 'en' ? 'Does it work without a connection?' : '沒有網路能用嗎？');
    assert.deepEqual(sheet.wide, [], `${slug} ${width}px: nothing wider than the screen`);
    await closePage(page);
  }
  await main.close();
});


// The planner on a sample layout, while the acts are announced but not their stages or times (event.json "tryout").
// The sample times look like the timetable's, so each screen that shows them says they are not announced: once, not per set.
const SAYS_TBA = () => { const seen = (q) => [...document.querySelectorAll(q)].filter((e) => e.getClientRects().length).map((e) => e.textContent).join(); return /尚未公布/.test(seen('.tbc-note, .mine-sum')) || /待公布/.test(seen('.lp-card .lp-head, .lp-card .lp-when')) || /時間表公布後再抽/.test(seen('#lotResult')); };
const TRY_SEEN = { 'fp:megaport2027:onboard': '1', 'fp:megaport2027:onboard-tbc': '1', 'fp:megaport2027:install-hint': FULL };
let tryRoot;
const artistsOf27 = loadEvent('megaport2027').artists;
const trySite = () => {
  if (!tryRoot) { tryRoot = path.join(tmp, 'tryout'); process.env.FP_BUILD = 'e2e-try'; try { build('megaport2027', { out: tryRoot, artifactOut: path.join(tmp, 'tryout-art') }); } finally { delete process.env.FP_BUILD; } }
  return serve({ root: tryRoot, port: 0 });
};
test('sample layout: hours, times, pick, clash, draw and 陣容 work as with the timetable, and each screen with times says once that they are not announced', { skip: SKIP }, async () => {
  const srv = await trySite();
  const base = `http://127.0.0.1:${srv.port}`;
  try {
    const page = await open(`${base}/megaport2027/`, { seed: TRY_SEEN });
    const clean = async (where) => assert.ok(await page.eval(SAYS_TBA), where);
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('#grid .block')].filter((h) => !/^\d\d:\d\d$/.test(h.querySelector('.tm').textContent) || h.querySelector('.tba') || h.classList.contains('fit6')).length), 0, 'every set: when it starts, nothing more');
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.times .hl')].map((h) => h.textContent).slice(0, 4)), ['12', '13', '14', '15'], 'the hours of the year before');
    // The line sits right under the stage names, and stays there, readable, however the board is scrolled.
    const note = () => { const n = document.querySelector('.tbc-note'); const s = n.querySelector('b').getBoundingClientRect(); return { text: n.textContent, under: (() => { const gap = s.top - document.querySelector('.sh b').getBoundingClientRect().bottom; return gap >= 2 && gap < 20; })(), inView: s.left >= 0 && s.right <= innerWidth }; };
    const want = { text: '舞台和時間尚未公布', under: true, inView: true };
    assert.deepEqual(await page.eval(note), want);
    // An orange pill in bold, so nobody takes the sample for the festival's timetable.
    assert.deepEqual(await page.eval(() => { const s = getComputedStyle(document.querySelector('.tbc-note b')); return [s.color, s.fontWeight, s.backgroundColor !== 'rgba(0, 0, 0, 0)', parseFloat(s.borderRadius) > 13]; }), ['rgb(194, 65, 12)', '600', true, true]);
    await page.eval(() => document.getElementById('board').scrollTo(300, 200));
    assert.deepEqual(await page.eval(note), want, 'scrolled down and right');
    await page.eval(() => document.getElementById('board').scrollTo(0, 0));
    await clean('board');
    const [a, b] = await page.eval(() => {
      const r = [...document.querySelectorAll('#grid .block')].map((x) => ({ id: x.dataset.id, t: x.offsetTop, h: x.offsetHeight, c: x.parentElement }));
      const clash = (x) => r.find((y) => y.c !== x.c && y.t < x.t + x.h && x.t < y.t + y.h);
      const one = r.find(clash);
      return [one.id, clash(one).id];
    });
    for (const id of [a, b]) await page.tap(`.block[data-id="${id}"]`);
    await page.tap('#tabMine');
    await page.until(() => !!document.querySelector('.draw'));
    await clean('我的');
    // The words: a performer may be one person, so a set is 這場, never 這團.
    const says = (sel) => page.eval((q) => [...document.querySelectorAll(q)].map((x) => x.textContent.trim()), sel);
    assert.deepEqual(await says('.ch b, .ch button'), ['時間撞場，選一組', '🎲 抽']);
    assert.deepEqual(await says('#clearBtn'), ['清除所有選取']);
    assert.deepEqual(await says('#grid .hit-tag'), ['撞場', '撞場']);
    assert.equal(await page.eval(() => document.getElementById('spInput').placeholder), '搜尋表演者...');
    await page.tap('.draw');
    assert.deepEqual(await says('#sheetTitle, #sheet .sub, #lotActions button'), ['撞團抽籤', '2 組演出撞場，交給命運決定！', '取消', '🎲 抽！']);
    await page.tap('[data-act="spin"]');
    await page.until(() => !!document.querySelector('[data-act="accept"]') && !document.getElementById('lotResult').hidden, { ms: 9000 });
    assert.match(await page.eval(() => document.getElementById('lotResult').textContent), /示範抽籤，時間表公布後再抽一次/);
    await clean('draw');
    assert.deepEqual(await says('#lotActions button'), ['再抽一次', '好👌🏻']);
    await page.tap('[data-act="accept"]');
    await page.until(() => JSON.parse(localStorage.getItem('fp:megaport2027:picks')).prefs.length === 1, { ms: 5000 });
    assert.equal(await page.eval(() => JSON.parse(localStorage.getItem('fp:megaport2027:picks')).tbc), true);
    await page.until(() => document.getElementById('sheet').hidden, { ms: 5000 });
    // 陣容: newest announcement first; 想看 is a pick; the name opens the card.
    await page.tap('#tabActs');
        const rows = await page.eval(() => ({ heads: [...document.querySelectorAll('#actsIn h2')].map((h) => h.textContent), n: document.querySelectorAll('.act').length, on: document.querySelectorAll('.act-want[aria-pressed="true"]').length, foot: document.querySelector('.acts-foot').textContent }));
    assert.equal(rows.n, loadEvent('megaport2027').tryout.length);
    assert.equal(rows.on, 2);
    assert.equal(rows.heads[0], '入坑指南'); // the guides first (their own test below), then the acts
    assert.match(rows.heads[1], /公布$/);
    assert.match(rows.foot, /這是非官方的排團工具。/);
    await page.eval(() => document.querySelector('.act[data-id="act-the-hu"] .act-want').click());
    assert.equal(await page.eval(() => JSON.parse(localStorage.getItem('fp:megaport2027:picks')).picks.includes('act-the-hu')), true);
    await page.eval(() => document.querySelector('.act[data-id="act-enno-cheng"] .act-open').click());
    await page.until(() => !document.getElementById('lpCard').hidden);
    assert.match(await page.eval(() => document.getElementById('lpCard').textContent), /\d\d:\d\d – \d\d:\d\d，待公布/);
    await clean('card');
    // Where to listen and where to follow the act are two blocks; the players take the place of the streaming links.
    await page.eval(() => document.getElementById('lpBackdrop').click());
    await page.eval(() => document.querySelector('.act[data-id="act-the-hu"] .act-open').click());
    await page.until(() => !!document.querySelector('#lpEmbed iframe'));
    const blocks = () => ({ players: [...document.querySelectorAll('#lpEmbed [data-emb]')].map((b) => b.textContent), links: [...document.querySelectorAll('#lpPlat a')].length, social: [...document.querySelectorAll('#lpSocial a')].map((a) => a.textContent + a.getAttribute('aria-label') + a.querySelectorAll('svg').length + a.offsetHeight + getComputedStyle(a).borderRadius), heads: [...document.querySelectorAll('.lp-sec')].filter((h) => !h.hidden).map((h) => h.textContent) });
    assert.deepEqual(await page.eval(blocks), { players: ['Spotify', 'Apple Music', 'YouTube'], links: 0, social: ['Instagram14450%', 'Facebook14450%', '官方網站14450%'], heads: ['串流', '社群與官網'] });
    // Increase Contrast: a solid bar.
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-contrast', value: 'more' }] });
    assert.equal(await page.eval(() => getComputedStyle(document.querySelector('.dock .tabbar')).backdropFilter), 'none');
    await closePage(page);
    // Without players (offline, or a page that cannot load them) the streaming links lead the row of icons, inside the card.
    const plain = await open(`${base}/megaport2027/`, { seed: TRY_SEEN, width: 390 });
    await plain.eval(() => { FP_EVENT.features.embeds = false; document.getElementById('tabActs').click(); document.querySelector('.act[data-id="act-a0"] .act-open').click(); });
    const rows2 = await plain.eval(() => ({ listen: [...document.querySelectorAll('#lpPlat a')].map((a) => a.textContent), social: [...document.querySelectorAll('#lpSocial a')].map((a) => a.getAttribute('aria-label')), inside: [...document.querySelectorAll('.lp-plat a')].every((a) => a.getBoundingClientRect().right <= a.parentElement.getBoundingClientRect().right && a.scrollWidth <= a.clientWidth + 1) }));
    assert.deepEqual(rows2, { listen: [], social: ['Spotify', 'Apple Music', 'YouTube', 'Instagram', 'Facebook', '官方網站'], inside: true });
    await closePage(plain);
    // English: no Chinese left in the page's own words.
    const en = await open(`${base}/megaport2027/`, { seed: { ...TRY_SEEN, 'fp:megaport2027:lang': 'en' }, width: 320 });
    assert.deepEqual(await en.eval(() => ['.tbc-note', '#day1', '#tabActs b'].map((s) => document.querySelector(s).textContent).filter((x) => /[\u4e00-\u9fff]/.test(x))), []);
    assert.ok(await en.eval(() => document.documentElement.scrollWidth <= 320));
    await closePage(en);
  } finally { await srv.close(); }
});

// Chi: the long-press card is the centred pop-up, not a sheet, and nothing in it may jump: another act of the billing, another
// player or a button pressed leaves the card, its tabs and its buttons where they were.
test('megaport2027: the artist card pops up in the middle and holds still while its tabs, players and buttons are used', { skip: SKIP }, async () => {
  const srv = await trySite();
  const sets = tryoutPlanner(loadEvent('megaport2027')).schedule;
  const card = sets.find((s) => s.id === 'act-a0');
  const clashing = sets.find((s) => s.id !== card.id && s.day === card.day && s.start < card.end && card.start < s.end).id;
  try {
    for (const [width, height, opt] of [[390, 844, {}], [320, 568, {}], [874, 402, { safeArea: { top: 0, bottom: 21, left: 62, right: 62 } }], [1440, 900, { mobile: false }]]) {
      const page = await open(`http://127.0.0.1:${srv.port}/megaport2027/`, { width, height, seed: TRY_SEEN, ...opt });
      const at = `${width}×${height}`;
      await page.send('Network.setBlockedURLs', { urls: ['*open.spotify.com*', '*embed.music.apple.com*', '*youtube-nocookie.com*'] });
      await page.eval(() => { document.getElementById('tabActs').click(); document.querySelector('.act[data-id="act-a0"] .act-open').click(); });
      await page.until(() => !!document.querySelector('#lpEmbed iframe'));
      await page.eval(CARD_IN);
      const look = () => {
        const box = (q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.top, r.bottom].map(Math.round); };
        return { card: box('#lpCard'), tabs: box('.lp-tabs'), name: box('#lpName'), button: box('.lp-btns')[1], scroll: ['#lpCard', '.lp-main'].map((q) => document.querySelector(q).scrollTop) };
      };
      const first = await page.eval(look);
      assert.ok(Math.abs(first.card[0] - (height - first.card[1])) <= 1, `${at}: in the middle ${first.card}`);
      assert.ok(first.card[0] >= 12, `${at}: room around it ${first.card}`);
      // It scrolls as far as its tallest act needs, and no further.
      const [kept, own] = await page.eval(() => { const m = document.querySelector('.lp-main'); const s = getComputedStyle(m).display === 'contents' ? document.getElementById('lpCard') : m; const k = s.scrollHeight; const v = m.style.getPropertyValue('--tall'); m.style.removeProperty('--tall'); const n = s.scrollHeight; m.style.setProperty('--tall', v); return [k, n]; });
      assert.ok(Math.abs(kept - own) <= 1, `${at}: no blank at the end (${kept}, content ${own})`);
      const press = async (q) => { await page.eval((x) => document.querySelector(x).click(), q); return page.eval(look); };
      assert.deepEqual(await press('[data-lp-tab="1"]'), first, `${at}: 王識賢`);
      assert.ok((await page.eval(() => document.getElementById('lpBio').textContent)).includes(loadEvent('megaport2027').artists['王識賢'].bio), `${at}: and his own intro`);
      assert.deepEqual(await press('[data-lp-tab="0"]'), first, `${at}: back to 美秀集團`);
      await page.eval(() => { for (const q of ['#lpCard', '.lp-main']) document.querySelector(q).scrollTop = 60; });
      const down = await page.eval(look);
      assert.deepEqual(await press('[data-lp-tab="1"]'), down, `${at}: the same with the card scrolled`);
      await press('[data-lp-tab="0"]');
      await page.eval(() => { for (const q of ['#lpCard', '.lp-main']) document.querySelector(q).scrollTop = 0; });
      for (const k of ['appleMusic', 'youtube', 'spotify']) assert.deepEqual(await press(`[data-emb="${k}"]`), first, `${at}: ${k}`);
      assert.deepEqual(await press('[data-lp-act="add"]'), first, `${at}: picked`);
      assert.deepEqual(await press('[data-lp-act="remove"]'), first, `${at}: taken out`);
      await page.eval(() => document.getElementById('lpBackdrop').click());
      await page.until(() => document.getElementById('lpCard').hidden);
      // A set that clashes with a pick: adding it decides nothing (that is for 我的) and leaves the button where it is.
      await page.eval((id) => { document.querySelector(`.act[data-id="${id}"] .act-want`).click(); document.querySelector('.act[data-id="act-a0"] .act-open').click(); }, clashing);
      await page.eval(CARD_IN);
      const clash = await page.eval(look);
      assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.lp-btns button')].map((b) => b.textContent)), ['加入我的'], `${at}: one thing to press, and it says there is a clash`);
      assert.deepEqual(await press('[data-lp-act="add"]'), clash, `${at}: added`);
      assert.deepEqual(await page.eval(() => { const v = JSON.parse(localStorage.getItem('fp:megaport2027:picks')); return [v.picks.length, v.prefs]; }), [2, []], `${at}: both are in, nothing decided`);
      assert.equal(await page.eval(() => [...document.querySelectorAll('.lp-btns button')].every((b) => b.scrollWidth <= b.clientWidth + 1)), true, `${at}: button labels fit`);
      await page.eval(() => localStorage.removeItem('fp:megaport2027:picks'));
      await closePage(page);
    }
  } finally { await srv.close(); }
});

// Chi: the timetable looked like a box inside the page. Nothing frames the board, it reaches every edge of the window, and
// the page has one flat colour: a stage's colour is a small square before its name.
test('megaport2027: the board reaches every edge of the window, with no frame and no stripes', { skip: SKIP }, async () => {
  const srv = await trySite();
  try {
    for (const [width, height, opt] of [[390, 844, {}], [874, 402, { safeArea: { top: 0, bottom: 21, left: 62, right: 62 } }], [1024, 1366, {}], [1440, 900, { mobile: false }], [1920, 1300, { mobile: false }]]) {
      const page = await open(`http://127.0.0.1:${srv.port}/megaport2027/`, { width, height, seed: TRY_SEEN, ...opt });
      const at = `${width}×${height}`;
      const look = await page.eval(() => {
        const css = (el, pseudo) => getComputedStyle(el, pseudo); const px = (v) => parseFloat(v) || 0; const box = (el) => el.getBoundingClientRect();
        const b = document.getElementById('board'); const cols = [...document.querySelectorAll('.col')]; const heads = [...document.querySelectorAll('.sh')]; const top = document.getElementById('top');
        const end = () => Math.round(Math.max(box(cols.at(-1)).right, box(cols.at(-1)).right + px(css(cols.at(-1), '::after').width)));
        const out = {
          frame: [px(css(b).borderTopWidth), px(css(b).borderLeftWidth), px(css(b).borderTopLeftRadius)],
          board: [Math.round(box(b).left), innerWidth - Math.round(box(b).right), innerHeight - Math.round(box(b).bottom)],
          header: css(top).display === 'none' ? [0, 0, 0] : [Math.round(box(top).left), innerWidth - Math.round(box(top).right), Math.round(box(b).top - box(top).bottom)],
          rail: Math.round(box(document.querySelector('.times')).left), railClear: css(document.querySelector('.times')).backgroundColor === 'rgba(0, 0, 0, 0)' && css(document.querySelector('.times')).backgroundImage === 'none' && box(document.querySelector('.corner')).bottom <= box(document.querySelector('.sh')).bottom, // the corner hides the hours behind the stage names, and nothing below them
          headsMeetCols: heads.every((h, i) => Math.abs(box(h).left - box(cols[i]).left) < 1 && box(h).bottom >= box(cols[i]).top),
          toBottom: cols.every((c) => box(c).bottom >= innerHeight - 1),
          plain: cols.every((c) => css(c).backgroundColor === 'rgba(0, 0, 0, 0)'), squares: new Set(heads.map((h) => css(h.querySelector('b'), '::before').backgroundColor)).size,
        };
        b.scrollTo(b.scrollWidth, b.scrollHeight);
        return { ...out, right: end(), lastClear: Math.max(...[...document.querySelectorAll('.block')].map((x) => box(x).bottom)) <= box(document.getElementById('dock')).top, colsStillToBottom: cols.every((c) => box(c).bottom >= innerHeight - 1) };
      });
      assert.deepEqual(look, { frame: [0, 0, 0], board: [0, 0, 0], header: [0, 0, 0], rail: 0, railClear: true, headsMeetCols: true, toBottom: true, plain: true, squares: 6, right: width, lastClear: true, colsStillToBottom: true }, at);
      await closePage(page);
    }
  } finally { await srv.close(); }
});

// Chi's pick (2026-12-23): when first, then who in big letters, to the left; a pick is its stage's colour with a check.
test('megaport2027: a set says when, then who, to the left; a pick has a check, not only a colour; one flat page colour', { skip: SKIP }, async () => {
  const srv = await trySite();
  try {
    for (const [theme, bg, base] of [['light', 'rgb(255, 255, 255)', 'rgb(242, 242, 247)'], ['dark', 'rgb(0, 0, 0)', 'rgb(28, 28, 30)']]) {
      const page = await open(`http://127.0.0.1:${srv.port}/megaport2027/`, { width: 390, theme, seed: TRY_SEEN });
      await page.tap('.block[data-id="act-the-hu"]');
      await sleep(400);
      const look = await page.eval(() => {
        const css = (q, p) => getComputedStyle(typeof q === 'string' ? document.querySelector(q) : q, p);
        const b = document.querySelector('.block[data-id="act-obsess"]'); const [tm, nm] = ['.tm', '.nm'].map((q) => b.querySelector(q));
        const left = (e) => { const r = document.createRange(); r.selectNodeContents(e); return Math.round(r.getBoundingClientRect().left - b.getBoundingClientRect().left); };
        return { page: css('body').backgroundColor, block: css(b).backgroundColor, over: tm.getBoundingClientRect().bottom <= nm.getBoundingClientRect().top + 1, lefts: [left(tm), left(nm)], name: [css(nm).fontSize, css(nm).fontWeight],
          check: [css('.block[data-id="act-the-hu"] .tm', '::before').content, css(tm, '::before').content] };
      });
      assert.deepEqual({ ...look, lefts: Math.abs(look.lefts[0] - look.lefts[1]) <= 1 && look.lefts[0] < 14 }, { page: bg, block: base, over: true, lefts: true, name: ['17px', '700'], check: ['""', 'none'] }, theme);
      await page.eval(() => localStorage.removeItem('fp:megaport2027:picks'));
      await closePage(page);
    }
  } finally { await srv.close(); }
});

test('megaport2027: 陣容 is a list: who the act is under its name, one tap marks it, nothing cut off', { skip: SKIP }, async () => {
  const srv = await trySite();
  try {
    for (const [width, lang] of [[390, 'zh'], [320, 'zh'], [390, 'en'], [1280, 'zh']]) {
      const page = await open(`http://127.0.0.1:${srv.port}/megaport2027/`, { width, height: 844, mobile: width < 700, theme: 'light', seed: { ...TRY_SEEN, 'fp:megaport2027:lang': lang } });
      const at = `${width} ${lang}`;
      await page.eval(() => document.getElementById('tabActs').click());
      const rows = await page.eval(() => [...document.querySelectorAll('.act')].map((a) => { const r = a.getBoundingClientRect(); const w = a.querySelector('.act-want').getBoundingClientRect(); return { id: a.dataset.id, who: a.querySelector('small')?.textContent || '', left: Math.round(r.left), tap: Math.min(w.width, w.height), inside: w.right <= r.right + 1, cut: [...a.querySelectorAll('b, small')].some((x) => x.scrollWidth > x.clientWidth + 1 || getComputedStyle(x).textOverflow === 'ellipsis') }; }));
      if (width < 700) assert.equal(new Set(rows.map((r) => r.left)).size, 1, `${at}: one column`);
      else assert.ok(new Set(rows.map((r) => r.left)).size > 1, `${at}: room for more than one`);
      assert.deepEqual(rows.filter((r) => r.cut || !r.inside || r.tap < 44).map((r) => r.id), [], at);
      const hu = rows.find((r) => r.id === 'act-the-hu').who;
      assert.equal(hu, lang === 'zh' ? artistsOf27['The HU'].bio.split('。')[0] : artistsOf27['The HU'].bioEn.split('. ')[0], at);
      assert.ok(rows.every((r) => r.who), `${at}: every act`);
      const colour = () => getComputedStyle(document.querySelector('.act[data-id="act-the-hu"] .act-want svg circle')).fill;
      const before = await page.eval(colour);
      await page.eval(() => document.querySelector('.act[data-id="act-the-hu"] .act-want').click());
      assert.notEqual(await page.eval(colour), before, `${at}: marked`);
      assert.equal(await page.eval(() => document.querySelector('.act[data-id="act-the-hu"] .act-want').getAttribute('aria-pressed')), 'true');
      await page.eval(() => localStorage.clear());
      await closePage(page);
    }
  } finally { await srv.close(); }
});

test('megaport2027: a clash in 我的 is settled by tapping a set, changed by tapping another, opened again by tapping the same', { skip: SKIP }, async () => {
  const srv = await trySite();
  const sets = tryoutPlanner(loadEvent('megaport2027')).schedule;
  const a = sets.find((x) => x.id === 'act-a0');
  const b = sets.find((x) => x.id !== a.id && x.day === a.day && x.start < a.end && a.start < x.end);
  const late = sets.filter((x) => x.day === a.day && x.start > '19:00').sort((x, y) => x.start.localeCompare(y.start))[0];
  try {
    const page = await open(`http://127.0.0.1:${srv.port}/megaport2027/`, { width: 390, seed: { ...TRY_SEEN, 'fp:megaport2027:picks': JSON.stringify({ v: 1, picks: [a.id, b.id, late.id], prefs: [], tbc: true, t: 1 }) } });
    await page.tap('#tabMine');
    const state = () => ({ head: document.querySelector('.ch b').textContent, button: document.querySelector('.ch button').textContent, going: [...document.querySelectorAll('.cluster .item')].filter((x) => x.getAttribute('aria-checked') === 'true').map((x) => x.dataset.id), off: [...document.querySelectorAll('.cluster .item.off')].map((x) => x.dataset.id), n: document.querySelectorAll('.cluster .item').length, tab: document.getElementById('mineSub').textContent });
    const tap = async (id) => { await page.tap(`.cluster .item[data-id="${id}"]`); return page.eval(state); };
    const open0 = { head: '時間撞場，選一組', button: '🎲 抽', going: [], off: [], n: 2, tab: '撞 1' };
    assert.deepEqual(await page.eval(state), open0);
    assert.deepEqual(await tap(a.id), { head: '撞場已決定', button: '🎲 重抽', going: [a.id], off: [b.id], n: 2, tab: '' });
    assert.deepEqual(await tap(b.id), { head: '撞場已決定', button: '🎲 重抽', going: [b.id], off: [a.id], n: 2, tab: '' });
    await page.tap('.ch button');
    assert.equal(await page.eval(() => document.querySelectorAll('#sheet .cand').length), 2, 'drawing again takes both');
    await page.tap('[data-act="close"]');
    await page.until(() => document.getElementById('sheet').hidden);
    assert.deepEqual(await tap(b.id), open0);
    // A long gap is said, and every set says its stage in that stage's colour.
    assert.match(await page.eval(() => document.querySelector('.gap').textContent), /^空檔 /);
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.item .stg')].map((x) => [x.textContent, getComputedStyle(x).backgroundColor !== 'rgba(0, 0, 0, 0)'])).then((x) => x.every(([n, c]) => n && c)), true);
    assert.ok(await page.eval(() => [...document.querySelectorAll('.mday h2')].some((h) => h.textContent === '3/20 星期六')));
    await closePage(page);
  } finally { await srv.close(); }
});

// Chi's phone, 2026-12-23: the hours ran over the stage names, and the note's whole row hid the timetable beside the pill.
test('megaport2027: scrolled down, the hours pass under the stage names, and the note floats without hiding what is beside it', { skip: SKIP }, async () => {
  const srv = await trySite();
  try {
    for (const [width, height, opt] of [[375, 812, {}], [874, 402, { safeArea: { top: 0, bottom: 21, left: 62, right: 62 } }]]) {
      const page = await open(`http://127.0.0.1:${srv.port}/megaport2027/`, { width, height, seed: TRY_SEEN, ...opt });
      const got = await page.eval(() => {
        const b = document.getElementById('board'); const box = (q) => document.querySelector(q).getBoundingClientRect();
        // What shows counts, not what takes a tap: a see-through corner does not hide an hour.
        const paints = getComputedStyle(document.querySelector('.corner')).backgroundImage !== 'none';
        const st = document.createElement('style'); st.textContent = `.times, .hl { pointer-events: auto !important; } .corner { pointer-events: ${paints ? 'auto' : 'none'} !important; }`; document.head.append(st);
        const over = []; let seen = 0;
        for (const x of [0, 90, 201]) for (let y = 0; y <= b.scrollHeight - b.clientHeight; y += 15) {
          b.scrollTo({ left: x, top: y, behavior: 'instant' });
          const top = b.getBoundingClientRect().top;
          for (const h of document.querySelectorAll('.hl')) { const r = h.getBoundingClientRect(); const cy = (r.top + r.bottom) / 2; if (cy < top + 2 || cy > top + 36) continue; seen++; if (document.elementFromPoint((r.left + r.right) / 2, cy)?.closest('.hl, .times')) over.push([x, y, h.textContent]); }
        }
        // Beside the pill, at its middle: a set there shows and takes the tap.
        let beside = 0; const pill = box('.tbc-note b'); const cy = (pill.top + pill.bottom) / 2;
        for (let y = 0; y <= b.scrollHeight - b.clientHeight; y += 15) { b.scrollTo({ left: 0, top: y, behavior: 'instant' }); if (document.elementFromPoint(pill.left - 12, cy)?.closest('.block')) beside++; }
        b.scrollTo({ left: 0, top: 0, behavior: 'instant' });
        const firstSet = Math.min(...[...document.querySelectorAll('.block')].map((x) => x.getBoundingClientRect().top));
        return { seen: seen > 0, over: over.slice(0, 5), beside: beside > 0, row: Math.round(box('.tbc-note').height), clearAtRest: pill.bottom <= firstSet };
      });
      assert.deepEqual(got, { seen: true, over: [], beside: true, row: 0, clearAtRest: true }, `${width}×${height}`);
      await closePage(page);
    }
  } finally { await srv.close(); }
});

test('megaport2027: the card’s buttons keep to one line in every state, on a small phone and in English too', { skip: SKIP }, async () => {
  const srv = await trySite();
  try {
    for (const [width, lang] of [[402, 'zh'], [390, 'zh'], [320, 'zh'], [390, 'en'], [320, 'en']]) {
      const picks = (ids, prefs = []) => JSON.stringify({ v: 1, picks: ids, prefs, tbc: true, t: 1 });
      const page = await open(`http://127.0.0.1:${srv.port}/megaport2027/`, { width, height: 844, seed: { ...TRY_SEEN, 'fp:megaport2027:lang': lang } });
      const seen = new Set();
      for (const p of [picks([]), picks(['act-a1']), picks(['act-a1', 'act-a0']), picks(['act-a1', 'act-a0'], ['act-a1']), picks(['act-a1', 'act-a0'], ['act-a0'])]) {
        await page.eval((v) => localStorage.setItem('fp:megaport2027:picks', v), p);
        await page.reload();
        await page.until(() => document.querySelector('.act, #tabActs'));
        await page.eval(() => { document.getElementById('tabActs').click(); document.querySelector('.act[data-id="act-a0"] .act-open').click(); });
        await page.eval(CARD_IN);
        const b = await page.eval(() => { const row = document.querySelector('.lp-btns').getBoundingClientRect(); return [...document.querySelectorAll('.lp-btns button')].map((x) => { const r = x.getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(x); const t = range.getBoundingClientRect(); return { text: x.textContent, one: r.height <= 45 && range.getClientRects().length === 1, inside: r.left >= row.left - 1 && r.right <= row.right + 1 && t.left >= r.left + 4 && t.right <= r.right - 4 }; }); });
        for (const x of b) { seen.add(x.text); assert.ok(x.one && x.inside, `${width} ${lang} ${JSON.stringify(x)}`); }
      }
      assert.deepEqual([...seen].sort(), (lang === 'zh' ? ['加入我的', '移除'] : ['Add to Picks', 'Remove']).sort(), 'the card only adds and removes; a clash is settled in 我的');
      // Added: the button says what it does, the message has the cheer.
      await page.eval(() => { localStorage.setItem('fp:megaport2027:picks', JSON.stringify({ v: 1, picks: ['act-a1', 'act-shallow-levee'], prefs: [], tbc: true, t: 1 })); });
      await page.reload();
      await page.until(() => document.querySelector('#tabActs'));
      await page.eval(() => { document.getElementById('tabActs').click(); document.querySelector('.act[data-id="act-a0"] .act-open').click(); });
      await page.eval(CARD_IN);
      await page.eval(() => document.querySelector('[data-lp-act="add"]').click());
      assert.match(await page.eval(() => document.getElementById('toast').textContent), lang === 'zh' ? /^Gogogo！已加入 美秀集團/ : /^Gogogo! Added Amazing Show/);
      // The clash line: every act keeps its time in one piece, and the message uses the width it has.
      const lines = await page.eval(() => { const r = document.createRange(); const out = []; for (const el of document.querySelectorAll('.lp-warn .one')) { r.setStart(el.firstChild, 0); r.setEnd(el.firstChild, 5); out.push([r.toString(), r.getClientRects().length]); } return out; });
      assert.ok(lines.every(([t, n]) => /^\d\d:\d\d$/.test(t) && n === 1), JSON.stringify(lines));
      const toastLines = await page.eval(() => { const el = document.getElementById('toast'); return [Math.round(el.getBoundingClientRect().height), el.scrollWidth]; });
      if (width >= 390) assert.ok(toastLines[0] < 44, `${width} ${lang}: one line (${toastLines})`);
      const seenToast = await page.eval(() => { const el = document.getElementById('toast'); el.style.transition = 'none'; el.style.pointerEvents = 'auto'; const r = el.getBoundingClientRect(); const c = document.getElementById('lpCard').getBoundingClientRect(); return { front: document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2) === el, below: r.top >= c.bottom, inView: r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth }; });
      assert.deepEqual(seenToast, { front: true, below: true, inView: true }, `${width} ${lang}: the message shows, clear of the card`);
      await page.eval(() => localStorage.clear()); // the next page starts from its own language
      await closePage(page);
    }
  } finally { await srv.close(); }
});

test('megaport2027: the walkthrough’s example card looks like the real one, and a tapped step wears no focus ring', { skip: SKIP }, async () => {
  const srv = await trySite();
  try {
    const page = await open(`http://127.0.0.1:${srv.port}/megaport2027/`, { width: 390, height: 844, onboard: true, ua: UA.iphone });
    await onStep(page, '先玩玩看怎麼排');
    await page.tap('#sheet [data-act="ob-next"]');
    await onStep(page, '長按查看表演者資訊');
    const look = await page.eval(() => { const m = document.querySelector('.ob-mock'); const css = (q) => getComputedStyle(m.querySelector(q)); return { stage: !!m.querySelector('.lp-top .stg'), old: !!m.querySelector('.pill, .lp-head'), centred: css('.lp-top').textAlign, dashed: css('.ob-play').borderTopStyle, border: getComputedStyle(m).borderTopWidth, ring: getComputedStyle(document.activeElement).outlineStyle, inSheet: document.getElementById('sheet').contains(document.activeElement) }; });
    assert.deepEqual(look, { stage: true, old: false, centred: 'center', dashed: 'none', border: '0px', ring: 'none', inSheet: true });
    await closePage(page);
  } finally { await srv.close(); }
});

test('megaport2027: the card is glass, not coloured: the name, the stage’s tag with the time, and what to press come first', { skip: SKIP }, async () => {
  const srv = await trySite();
  try {
    for (const [width, height, opt] of [[390, 844, {}], [320, 568, {}], [874, 402, { safeArea: { top: 0, bottom: 21, left: 62, right: 62 } }]]) {
      const page = await open(`http://127.0.0.1:${srv.port}/megaport2027/`, { width, height, seed: { ...TRY_SEEN, 'fp:megaport2027:picks': JSON.stringify({ v: 1, picks: ['act-a1'], prefs: [], tbc: true, t: 1 }) }, ...opt });
      const at = `${width}×${height}`;
      for (const id of ['act-enno-cheng', 'act-a0', 'act-imdifficult']) {
        await page.eval((x) => { document.getElementById('tabActs').click(); document.querySelector(`.act[data-id="${x}"] .act-open`).click(); }, id);
        await page.eval(CARD_IN);
        const look = await page.eval(() => {
          const box = (q) => document.querySelector(q).getBoundingClientRect(); const c = box('#lpCard'); const top = box('.lp-top'); const css = (q) => getComputedStyle(document.querySelector(q)); const none = 'rgba(0, 0, 0, 0)';
          const inside = ['#lpName', '.lp-when', '#lpAct'].every((q) => box(q).top >= top.top && box(q).bottom <= top.bottom && box(q).left >= top.left && box(q).right <= top.right);
          return { first: top.top - c.top < 40, plain: css('.lp-top').backgroundColor === none, tag: css('.lp-when .stg').backgroundColor !== none, glass: /blur/.test(css('#lpCard').backdropFilter), inside, fits: [...document.querySelectorAll('.lp-top *:not(.sr-only)')].every((x) => x.scrollWidth <= x.clientWidth + 1 || getComputedStyle(x).display === 'inline'), tap: [...document.querySelectorAll('.lp-btns button')].every((b) => b.getBoundingClientRect().height >= 44) };
        });
        assert.deepEqual(look, { first: true, plain: true, tag: true, glass: true, inside: true, fits: true, tap: true }, `${at} ${id}`);
        await page.eval(() => document.getElementById('lpBackdrop').click());
        await page.until(() => document.getElementById('lpCard').hidden);
      }
      await closePage(page);
    }
  } finally { await srv.close(); }
});

// Chi: the black strip under the hours hid the stages and their names when the board is scrolled sideways.
test('megaport2027: scrolled sideways, the stages reach the left edge, the floating hours let taps through and no stage name is cut there', { skip: SKIP }, async () => {
  const srv = await trySite();
  try {
    const page = await open(`http://127.0.0.1:${srv.port}/megaport2027/`, { width: 402, height: 874, seed: TRY_SEEN });
    const names = await page.eval(() => { const b = document.getElementById('board'); const out = []; for (let x = 0; x <= b.scrollWidth - b.clientWidth; x += 20) { b.scrollLeft = x; for (const h of document.querySelectorAll('.sh')) { const c = h.getBoundingClientRect(); const n = h.querySelector('b').getBoundingClientRect(); if (c.right >= n.width + 14 && n.left < 0) out.push([x, h.textContent, n.left]); } } return out; });
    assert.deepEqual(names, [], 'names cut on the left');
    const under = await page.eval(() => { const b = document.getElementById('board'); b.scrollTo(150, 0); const hit = [...document.querySelectorAll('.block')].map((x) => [x, x.getBoundingClientRect()]).find(([, r]) => r.left < 10 && r.right > 60 && r.bottom < innerHeight - 120); return hit && document.elementFromPoint(14, hit[1].top + hit[1].height / 2)?.closest('.block') === hit[0]; });
    assert.equal(under, true, 'a set under the hours takes the tap');
    await closePage(page);
  } finally { await srv.close(); }
});

test('megaport2027: a phone on its side leaves room for the island only on the side it is on', { skip: SKIP }, async () => {
  const srv = await trySite();
  try {
    const page = await open(`http://127.0.0.1:${srv.port}/megaport2027/`, { width: 874, height: 402, safeArea: { top: 0, bottom: 21, left: 62, right: 62 }, seed: TRY_SEEN });
    const turned = (o) => page.eval(async (v) => {
      Object.defineProperty(window, 'orientation', { value: v, configurable: true }); dispatchEvent(new Event('orientationchange')); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const x = (q, side) => [...document.querySelectorAll(q)].map((e) => e.getBoundingClientRect()[side]);
      return { hours: Math.round(Math.min(...x('.hl', 'left'))), first: Math.round(Math.min(...x('.col', 'left'))), last: Math.round(874 - Math.max(...x('.block', 'right'))), fits: document.getElementById('board').scrollWidth <= 874 };
    }, o);
    const left = await turned(90);
    assert.ok(left.hours >= 53 && left.first <= 80 && left.last <= 20 && left.fits, `island on the left (it reaches 51): ${JSON.stringify(left)}`);
    const right = await turned(-90);
    assert.ok(right.hours >= 12 && right.first === 40 && right.last >= 53 && right.fits, `island on the right: ${JSON.stringify(right)}`);
    await closePage(page);
  } finally { await srv.close(); }
});

test('from the lineup page to the sample layout to the timetable: 想看 becomes picks, everyone sees the note once, picks stay and sample decisions go', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'try-swap');
  const art = path.join(tmp, 'try-swap-art');
  const as = (id, ev) => { process.env.FP_BUILD = id; try { buildEvent(ev, { out: root, artifactOut: art }); } finally { delete process.env.FP_BUILD; } };
  as('e2e-1', lineupEvent());
  const srv = await serve({ root, port: 0 });
  const url = `http://127.0.0.1:${srv.port}/megaport2027/`;
  const saved = () => JSON.parse(localStorage.getItem('fp:megaport2027:picks'));
  const becomes = (page, id) => page.until((x) => document.querySelectorAll('#grid .block').length > 0 && FP_EVENT.build === x, { args: [id], ms: 15000 });
  try {
    // Two acts on one bill (美秀集團 ft. 王識賢) are one set.
    const page = await open(url, { ready: LU_READY, onboard: true, seed: { 'fp:megaport2027:want': JSON.stringify({ v: 1, ids: ['the-hu', '美秀集團', '王識賢'] }), 'fp:megaport2027:install-hint': FULL } });
    await page.until(() => navigator.serviceWorker.controller !== null, { ms: 10000 });
    await page.until(async () => (await caches.keys()).includes('fp-megaport2027-e2e-1'));
    as('e2e-2', loadEvent('megaport2027'));
    await page.reload();
    await becomes(page, 'e2e-2');
    assert.deepEqual((await page.eval(saved)).picks.sort(), ['act-a0', 'act-the-hu']);
    assert.equal(await page.eval(() => caches.keys().then((k) => k.join())), 'fp-megaport2027-e2e-2', 'the lineup page’s copy is gone');
    await onStep(page, '先玩玩看怎麼排');
    assert.match(await page.eval(() => document.getElementById('sheet').textContent), /舞台和時間還沒公布，先用 2026 年的當示範/);
    for (let i = 0; i < 4 && !(await page.eval(() => document.getElementById('sheet').hidden)); i++) { await page.eval(() => document.querySelector('#sheet .primary').click()); await sleep(400); }
    await page.reload();
    await becomes(page, 'e2e-2');
    await sleep(500);
    assert.doesNotMatch(await page.eval(() => (document.getElementById('sheet').hidden ? '' : document.getElementById('sheet').textContent)), /還沒公布/, 'once');
    await page.eval(() => { const p = JSON.parse(localStorage.getItem('fp:megaport2027:picks')); localStorage.setItem('fp:megaport2027:picks', JSON.stringify({ ...p, prefs: ['act-the-hu'] })); });
    // The timetable is out: the same ids, real stages and times.
    const e = loadEvent('megaport2027');
    const { status, tryout: sample, ...ev } = e.event;
    const plan = tryoutPlanner(e);
    e.event = { ...ev, days: sample.days.map((d) => ({ ...d, start: '12:00', end: '22:00' })), stages: sample.stages, rules: { ...ev.rules, bioSource: undefined } };
    e.schedule = plan.schedule.map(({ added, ...s }) => ({ ...s, start: s.start, end: s.end }));
    as('e2e-3', e);
    await page.reload();
    await becomes(page, 'e2e-3');
    assert.equal(await page.eval(() => document.querySelectorAll('.tbc-note, #tabActs, .tbd').length), 0);
    assert.ok(await page.eval(() => document.querySelector('.block[data-id="act-the-hu"]').classList.contains('sel') && document.querySelector('.block[data-id="act-a0"]').classList.contains('sel')), 'picks stay');
    await page.tap('.block[data-id="act-sim"]');
    const now = await page.eval(saved);
    assert.deepEqual([now.picks.sort(), now.prefs, now.tbc], [['act-a0', 'act-sim', 'act-the-hu'], [], undefined], 'decisions made on the sample are gone');
    await closePage(page);
  } finally { await srv.close(); }
});

// A release on its way out, as the live site serves it: Cloudflare adds its own markup to every HTML response, and for
// about a minute after a deploy some files still come back as the version before (`stale`: file → old contents).
async function edgeOf(root) {
  const srv = await serve({ root, port: 0 });
  const edge = { stale: {}, log: [] };
  let n = 0;
  let closing = false;
  const proxy = http.createServer((req, res) => {
    const file = new URL(req.url, 'http://x').pathname.replace('/megaport2027/', '');
    const up = http.request({ host: '127.0.0.1', port: srv.port, path: req.url, method: req.method, headers: { ...req.headers, 'if-none-match': '' } }, (r) => {
      const parts = [];
      r.on('data', (d) => parts.push(d));
      r.on('end', () => {
        let body = Buffer.concat(parts);
        if (file in edge.stale) body = edge.stale[file];
        else if (/html/.test(r.headers['content-type'] || '')) body = Buffer.from(String(body).replace('</body>', `<script>window.__edge=${++n}</script></body>`));
        if (r.statusCode === 200) edge.log.push(file || './');
        const { 'content-length': _, etag: __, ...headers } = r.headers;
        res.writeHead(r.statusCode, headers).end(body);
      });
    });
    // The service worker may still be downloading when a test closes the edge; before that, a broken connection is a 502.
    up.on('error', (e) => { if (closing) return; if (res.headersSent) res.destroy(e); else res.writeHead(502).end(String(e)); });
    req.pipe(up);
  });
  await new Promise((r) => { proxy.listen(0, '127.0.0.1', r); });
  edge.url = `http://127.0.0.1:${proxy.address().port}/megaport2027/`;
  edge.close = async () => { closing = true; proxy.closeAllConnections(); proxy.close(); await srv.close(); };
  return edge;
}
// 大港 2027 built as `id`; `mark` is this version's app.js saying which one it is (window.__app).
function release2027(root, id, mark) {
  process.env.FP_BUILD = id;
  try { build('megaport2027', { out: root, artifactOut: path.join(tmp, `${id}-art`) }); } finally { delete process.env.FP_BUILD; }
  const [app, sw] = ['app.js', 'sw.js'].map((f) => path.join(root, 'megaport2027', f));
  const sha = () => crypto.createHash('sha256').update(fs.readFileSync(app)).digest('hex');
  const before = sha();
  fs.appendFileSync(app, `\nwindow.__app = ${JSON.stringify(mark)};\n`);
  fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace(before, sha()));
}
const swIdle = (page) => page.until(async () => { const r = await navigator.serviceWorker.getRegistration(); return !!r && !r.installing; }, { ms: 15000 });

test('opened while a deploy is still spreading: never old and new files together, the whole new version once it is all there, only the changed files downloaded', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'spread');
  release2027(root, 'e2e-s1', 's1');
  const oldApp = fs.readFileSync(path.join(root, 'megaport2027', 'app.js'));
  const edge = await edgeOf(root);
  try {
    const page = await open(edge.url);
    await page.until(() => navigator.serviceWorker.controller !== null, { ms: 10000 });
    const now = () => page.eval(() => [document.querySelector('meta[name="fp-build"]').content, FP_EVENT.build, window.__app]);
    assert.deepEqual(await now(), ['e2e-s1', 'e2e-s1', 's1']);

    // The new version is out, but this phone still gets the old app.js.
    release2027(root, 'e2e-s2', 's2');
    edge.stale = { 'app.js': oldApp };
    edge.log.length = 0;
    await page.reload();
    await page.until(async () => (await caches.keys()).some((k) => k.endsWith('e2e-s2')), { ms: 15000 });
    await swIdle(page);
    await sleep(1500);
    assert.deepEqual(await now(), ['e2e-s1', 'e2e-s1', 's1'], 'the whole old version stays');
    assert.ok(!edge.log.includes('styles.css') && !edge.log.some((f) => f.startsWith('icon')), `unchanged files come from the phone: ${edge.log}`);

    // Everything is there: the next open gets all of it, and what already arrived is not downloaded again.
    edge.stale = {};
    edge.log.length = 0;
    await page.reload();
    await page.until(() => window.__app === 's2', { ms: 15000 });
    assert.deepEqual(await now(), ['e2e-s2', 'e2e-s2', 's2']);
    assert.ok(edge.log.includes('app.js') && !edge.log.includes('data.js'), `only what was missing: ${edge.log}`);
    assert.equal(await page.eval(() => caches.keys().then((k) => k.join())), 'fp-megaport2027-e2e-s2', 'old copies are removed');
    // Offline from here, with the files taken over from the old copy.
    await edge.close();
    await page.reload();
    await page.until(() => document.querySelectorAll('#grid .block').length > 0);
    assert.deepEqual(await now(), ['e2e-s2', 'e2e-s2', 's2']);
    await closePage(page);
  } finally {
    await edge.close();
  }
});

test('opened from the Home Screen for the first time: says it works offline once it does, and asks the phone to keep the picks', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'ready');
  release2027(root, 'e2e-r1', 'r1');
  const edge = await edgeOf(root);
  const spy = `window.__toasts = []; window.__persist = 0;
    Object.defineProperty(StorageManager.prototype, 'persisted', { value: async () => window.__persist > 0 });
    Object.defineProperty(StorageManager.prototype, 'persist', { value: async () => { window.__persist++; return true; } });
    addEventListener('DOMContentLoaded', () => new MutationObserver(() => window.__toasts.push(document.getElementById('toast').textContent)).observe(document.getElementById('toast'), { childList: true }));`;
  try {
    const visit = async (opts) => {
      const page = await open('about:blank', { ...opts, ready: () => true });
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: spy });
      await page.goto(edge.url);
      await page.until(() => navigator.serviceWorker.controller !== null, { ms: 10000 });
      await sleep(500);
      return page;
    };
    // In the browser: neither.
    const web = await visit({ ua: UA.iphone });
    assert.deepEqual(await web.eval(() => [window.__toasts, window.__persist]), [[], 0]);
    await web.eval(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); for (const k of await caches.keys()) await caches.delete(k); localStorage.clear(); });
    await closePage(web);
    // From the Home Screen, first with the walkthrough on screen: said after it closes, never on top of it.
    const app = await visit({ ua: UA.iphone, standalone: true, onboard: true });
    assert.deepEqual(await app.eval(() => [document.getElementById('sheet').hidden, window.__toasts, window.__persist]), [false, [], 1]);
    for (let i = 0; i < 6 && !(await app.eval(() => document.getElementById('sheet').hidden)); i++) { await app.eval(() => document.querySelector('#sheet .primary').click()); await sleep(400); }
    await app.until(() => window.__toasts.length > 0);
    assert.deepEqual(await app.eval(() => window.__toasts), ['可以離線用了']);
    // Opened again: nothing to say.
    await app.reload();
    await sleep(800);
    assert.deepEqual(await app.eval(() => window.__toasts), []);
    await closePage(app);
  } finally {
    await edge.close();
  }
});

test('the bar under the map stands out from the page behind it, light and dark', { skip: SKIP }, async () => {
  const { at } = await pictureServer();
  const seen = async (url, slug, theme) => {
    const page = await open(url, { theme, seed: { [`fp:${slug}:theme`]: theme } });
    await page.eval(() => window.FP_MAP.open());
    await page.until(() => !document.querySelector('.mv').hidden);
    // How far each floating thing is from the page's colour, 0–255 on its strongest channel.
    const r = await page.eval(() => {
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const px = (...layers) => { c.clearRect(0, 0, 1, 1); for (const l of layers) { c.fillStyle = l; c.fillRect(0, 0, 1, 1); } return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const back = getComputedStyle(document.querySelector('.mv')).backgroundColor;
      const page = px(getComputedStyle(document.documentElement).getPropertyValue('--bg'), back);
      return [...document.querySelectorAll('.mv-bar .tabbar, .mv-done, .mv-kept')].map((e) => Math.max(...px(getComputedStyle(document.documentElement).getPropertyValue('--bg'), back, getComputedStyle(e).backgroundColor).map((v, i) => Math.abs(v - page[i]))));
    });
    await closePage(page);
    return r;
  };
  const e = loadEvent('megaport2027');
  e.slug = 'mapdark';
  e.guides = null;
  e.event = { ...e.event, slug: 'mapdark', features: { ...e.event.features, homePath: false }, urls: { ...e.event.urls, site: 'https://chiparashi.tw/mapdark/' } };
  e.venue = { images: [{ label: 'a', url: `${at}/a.png` }, { label: 'b', url: `${at}/b.png` }], links: [{ label: 'x', url: 'https://megaportfest.com/' }] };
  const root = path.join(tmp, 'map-dark');
  buildEvent(e, { out: root, artifactOut: `${root}-art` });
  const srv = await serve({ root, port: 0 });
  servers.push(srv);
  for (const theme of ['dark', 'light']) {
    const r = await seen(`http://127.0.0.1:${srv.port}/mapdark/`, 'mapdark', theme);
    assert.ok(r.length === 3 && r.every((d) => d >= 12), `${theme}: ${r}`);
  }
});

test('認識演出者: every guide listed with the ones being listened to first, the latest of them on top, and the finished ones last', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'guide-order');
  release2027(root, 'e2e-go', 'go');
  const edge = await edgeOf(root);
  const page = await open(edge.url, { ua: UA.iphone, standalone: true });
  try {
    const all = await page.eval(() => window.FP_GUIDES.list.map((g) => ({ id: g.id, n: g.steps.length ?? g.steps })));
    const long = all.filter((g) => g.n > 2);
    const shown = () => page.eval(() => {
      window.FP_GUIDE.openList();
      return [...document.querySelectorAll('.gd-list [data-gd="guide"]')].map((b) => b.dataset.id);
    });
    assert.deepEqual(await shown(), all.map((g) => g.id), 'nothing heard: as announced');
    const [a, b, c] = [long[1], long[3], long[5]];
    const read = all.find((g) => !g.n); // introduction only: read is finished
    const finished = [a, read].filter(Boolean);
    await page.eval((h) => localStorage.setItem('fp:megaport2027:guide', JSON.stringify(h)), { [c.id]: 2, [a.id]: a.n, ...(read && { [read.id]: 1 }), [b.id]: 1 });
    const rest = all.filter((g) => ![a, b, c, read].includes(g)).map((g) => g.id);
    const last = all.filter((g) => finished.includes(g)).map((g) => g.id);
    assert.deepEqual(await shown(), [b.id, c.id, ...rest, ...last]);
    // Nothing says that all of them should be listened to: one list without headings, no 還沒聽 or 聽完了.
    assert.equal(await page.eval(() => document.querySelectorAll('.gd-list').length + document.querySelectorAll('.gd-side h3').length), 1);
    assert.doesNotMatch(await page.eval(() => document.querySelector('.gd-side').textContent), /還沒|聽完|看完|未聽/);
  } finally {
    await closePage(page);
    await edge.close();
  }
});

test('a link opened in a tab that already shows this page is read too: backup links and #show-, whatever is open', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'link-open-page');
  release2027(root, 'e2e-lo', 'lo');
  const edge = await edgeOf(root);
  const page = await open(edge.url, { ua: UA.iphone, standalone: true });
  // As typed into the address bar: only what comes after # differs, so the browser does not load the page again.
  const visit = async (hash) => {
    await page.eval((h) => { window.before = true; location.hash = h; }, hash);
    await page.until(() => !window.before && window.FP && document.readyState === 'complete');
  };
  const picks = () => page.eval(() => FP.snapshot().picks);
  const sheet = () => page.eval(() => (document.getElementById('sheet').hidden ? '' : document.getElementById('sheet').textContent));
  const toast = () => page.eval(() => document.getElementById('toast').textContent);
  try {
    // 可以離線用了 is said once, after the welcome is closed, and would take the place of the messages looked for here.
    await page.until(() => { document.querySelector('#sheet:not([hidden]) .ghost, #sheet:not([hidden]) .primary')?.click(); return /可以離線用了/.test(document.getElementById('toast').textContent); }, { every: 300 });
    const [x, y] = await page.eval(() => [...document.querySelectorAll('#grid .block')].slice(0, 2).map((e) => e.dataset.id));
    const link = await page.eval((id) => {
      FP.pick(id, true);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (q) => { window.copied = q; } } });
      document.getElementById('tabMine').click();
      document.getElementById('backupBtn').click();
      return new Promise((r) => setTimeout(() => r(new URL(window.copied).hash), 100));
    }, x);
    assert.match(link, /^#p2-/);
    // Nothing picked: restored, said, and dropped from the address.
    await page.eval((id) => FP.pick(id, false), x);
    await visit(link);
    assert.deepEqual(await picks(), [x]);
    assert.match(await toast(), /已從連結還原 1 組/);
    assert.equal(await page.eval(() => location.hash), '');
    // The same link again: it says there is nothing to do, rather than nothing at all.
    await visit(link);
    assert.match(await toast(), /跟目前的一樣，不用還原/);
    // Other picks, and a guide open over the page: the question is what is seen, and nothing changes before the answer.
    await page.eval((a, b) => { FP.pick(a, false); FP.pick(b, true); window.FP_GUIDE.open(window.FP_GUIDES.list[0].id); }, x, y);
    await page.until(() => sessionStorage.getItem('fp:megaport2027:guide-open'));
    await visit(link);
    assert.match(await sheet(), /要換成連結裡的嗎/);
    assert.deepEqual(await picks(), [y]);
    assert.equal(await page.eval(() => { const r = document.querySelector('[data-act="use-link"]').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).dataset.act; }), 'use-link', 'nothing lies over the question');
    await page.eval(() => document.querySelector('[data-act="use-link"]').click());
    assert.deepEqual(await picks(), [x]);
    // A broken one says so.
    await visit(link.slice(0, -1));
    assert.match(await sheet(), /沒有還原/);
    assert.deepEqual(await picks(), [x]);
    await page.eval(() => document.querySelector('#sheet [data-act="close"]').click());
    // #show-: opens on that show.
    const late = await page.eval(() => [...document.querySelectorAll('#grid .block')].at(-1).dataset.id);
    await page.eval(() => document.getElementById('tabMine').click());
    await visit(`#show-${late}`);
    await page.until((id) => { const r = document.querySelector(`#grid .block[data-id="${id}"]`)?.getBoundingClientRect(); return r && r.width && r.top >= 0 && r.bottom <= innerHeight; }, { args: [late] });
    assert.equal(await page.eval(() => location.hash), '');
    // Any other # is none of its business.
    await page.eval(() => { window.before = true; location.hash = '#other'; });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(await page.eval(() => window.before), true, 'not loaded again');
  } finally {
    await closePage(page);
    await edge.close();
  }
});

test('opening a backup link with a card on the way: what was restored is said after the card is closed, not over its buttons', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'link-card');
  release2027(root, 'e2e-lc', 'lc');
  const edge = await edgeOf(root);
  const said = () => { const e = document.getElementById('toast'); return e.classList.contains('show') ? e.textContent : ''; };
  try {
    const page = await open(`${edge.url}#p1-2`, { ua: UA.iphone, onboard: true, seed: { 'fp:megaport2027:onboard': '1', 'fp:megaport2027:onboard-tbc': '1' } });
    await onStep(page, IOS_INSTALL);
    await sleep(500);
    assert.equal(await page.eval(said), '', 'nothing over the card');
    assert.equal(await page.eval(() => FP.snapshot().picks.length), 1, 'restored all the same');
    await leaveCards(page);
    await page.until(said);
    assert.match(await page.eval(said), /已從連結還原 1 組/);
    await closePage(page);
    // No card today: said at once.
    const plain = await open(`${edge.url.replace('127.0.0.1', 'localhost')}#p1-2`, { ua: UA.iphone, seed: { 'fp:megaport2027:onboard-tbc': '1' } });
    assert.match(await plain.until(said), /已從連結還原 1 組/);
    await closePage(plain);
  } finally {
    await edge.close();
  }
});

test('再看一次教學 on 我的 shows every card again, counts for nothing, and is left without a question', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'guide-again');
  release2027(root, 'e2e-ga', 'ga');
  const edge = await edgeOf(root);
  const page = await open(edge.url, { ua: UA.iphone, onboard: false, seed: { 'fp:megaport2027:onboard-tbc': '1' } });
  const hidden = () => document.getElementById('sheet').hidden;
  const count = () => page.eval(() => localStorage.getItem('fp:megaport2027:install-hint'));
  try {
    assert.equal(await page.eval(hidden), true, 'everything was seen before');
    const before = await count();
    await page.tap('#tabMine');
    await page.until(() => document.getElementById('guideAgainBtn'));
    await page.tap('#guideAgainBtn');
    for (const title of ['先玩玩看怎麼排', '長按查看表演者資訊']) {
      await onStep(page, title);
      await page.tap('#sheet [data-act="ob-next"]');
    }
    await onStep(page, IOS_INSTALL); // though today's three are used up
    await page.tap('#sheet .ob-later');
    await page.until(hidden);
    assert.equal(await count(), before, 'not one of the day’s three');
    assert.equal(await page.eval(() => document.activeElement.id), 'guideAgainBtn');
    // Asked for, so a tap beside the card closes it, and it opens from the first card again.
    await page.tap('#guideAgainBtn');
    await onStep(page, '先玩玩看怎麼排');
    await page.eval(() => document.getElementById('scrim').click());
    await page.until(hidden);
    // On a computer the install card comes by itself only once, but is there again when asked for.
    const desk = await open(edge.url.replace('127.0.0.1', 'localhost'), { mobile: false, width: 1200, height: 800, seed: { 'fp:megaport2027:onboard-tbc': '1', 'fp:megaport2027:install-hint': '1' } });
    assert.equal(await desk.eval(hidden), true);
    await desk.eval(() => { document.getElementById('tabMine').click(); document.getElementById('guideAgainBtn').click(); });
    for (const title of ['先玩玩看怎麼排', '長按查看表演者資訊']) {
      await onStep(desk, title);
      await desk.eval(() => document.querySelector('#sheet [data-act="ob-next"]').click());
    }
    await onStep(desk, '安裝到電腦，沒網路也能開');
    await closePage(desk);
  } finally {
    await closePage(page);
    await edge.close();
  }
});

// A keyboard as the page sees it: a shorter visual viewport, and with `pushed` iOS has also moved the page up by that much.
const KEYBOARD = (kb, pushed) => {
  const vv = window.visualViewport;
  Object.defineProperty(vv, 'height', { configurable: true, get: () => innerHeight - kb });
  Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => (pushed ? kb : 0) });
  vv.dispatchEvent(new Event('resize'));
};

test('the restore card and the search panel stay in what the keyboard leaves: the box, the message and the buttons can be reached', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'restore-keyboard');
  release2027(root, 'e2e-rk', 'rk');
  const edge = await edgeOf(root);
  const page = await open(edge.url, { ua: UA.iphone, standalone: true });
  const box = (q) => page.eval((x) => { const r = document.querySelector(x).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, high: innerHeight }; }, q);
  const PARTS = ['#importText', '#importErr', '[data-act="close"]', '[data-act="import"]'];
  try {
    await page.eval(() => {
      document.querySelector('#sheet:not([hidden]) .ghost, #sheet:not([hidden]) .primary')?.click();
      document.getElementById('tabMine').click();
      document.getElementById('importBtn').click();
      document.getElementById('importText').value = 'https://example.test/#p2-1-0-xxx';
      document.querySelector('[data-act="import"]').click(); // the message is shown too
    });
    await page.until(() => document.getElementById('sheet').getAnimations().length === 0);
    const { high, bottom } = await box('#sheet');
    assert.equal(Math.round(bottom), high, 'without a keyboard it stays at the bottom');
    for (const pushed of [false, true]) {
      await page.eval(KEYBOARD, 330, pushed);
      const [from, to] = pushed ? [330, high] : [0, high - 330];
      for (const q of ['#sheet', ...PARTS]) {
        const b = await box(q);
        assert.ok(b.top >= from && b.bottom <= to + 1, `${q} ${b.top}-${b.bottom} is in ${from}-${to}, pushed: ${pushed}`);
      }
      // A phone on its side leaves about 130px: only the box and the buttons, whole.
      await page.eval(() => { document.getElementById('importErr').hidden = true; });
      await page.eval(KEYBOARD, high - 130, pushed);
      const [low, end] = pushed ? [high - 130, high] : [0, 130];
      for (const q of ['#sheet', '#importText', '[data-act="close"]', '[data-act="import"]']) {
        const b = await box(q);
        assert.ok(b.top >= low && b.bottom <= end + 1, `${q} ${b.top}-${b.bottom} is in ${low}-${end}, pushed: ${pushed}`);
      }
      await page.eval(() => { document.getElementById('importErr').hidden = false; });
    }
    await page.eval(KEYBOARD, 0, false);
    assert.equal(await page.eval(() => document.documentElement.classList.contains('kb-low')), false);
    // Search: a long list of results stays on the screen as well, one whole result at the least.
    await page.eval(() => { document.querySelector('[data-act="close"]').click(); document.getElementById('searchBtn').click(); const i = document.getElementById('spInput'); i.value = 'a'; i.dispatchEvent(new Event('input')); });
    await page.until(() => document.getElementById('sp').getAnimations().length === 0 && document.querySelectorAll('.sp-item').length > 4);
    for (const pushed of [false, true]) {
      for (const seen of [high - 330, 126]) {
        await page.eval(KEYBOARD, high - seen, pushed);
        const [low, end] = pushed ? [high - seen, high] : [0, seen];
        const [panel, list, first, field] = [await box('#sp'), await box('#spRes'), await box('.sp-item'), await box('#spInput')];
        assert.ok(panel.top >= low && field.bottom <= end + 1, `${panel.top}-${field.bottom} is in ${low}-${end}`);
        assert.ok(first.top >= list.top - 1 && first.bottom <= list.bottom + 1, `one whole result: ${first.top}-${first.bottom} in ${list.top}-${list.bottom}`);
      }
    }
    // Under 16px iOS zooms the page when a field is focused, and everything ends up in the wrong place.
    const css = fs.readFileSync(path.join(root, 'megaport2027', 'styles.css'), 'utf8');
    for (const m of css.matchAll(/([^{}]*(?:textarea|input|#copyText)[^{}]*)\{([^}]*font: [^}]*)\}/g)) {
      const px = Number(/font:[^;]*?(\d+)px/.exec(m[2])[1]);
      assert.ok(px >= 16, `${m[1].trim()}: ${px}px`);
    }
  } finally {
    await closePage(page);
    await edge.close();
  }
});

test('the backup link also carries how far each guide was listened to: restored whole, or added to what is there', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'guide-backup');
  release2027(root, 'e2e-gb', 'gb');
  const edge = await edgeOf(root);
  const page = await open(edge.url, { ua: UA.iphone, standalone: true });
  const heard = () => page.eval(() => Object.entries(JSON.parse(localStorage.getItem('fp:megaport2027:guide') || '{}')));
  const set = (guide, picks) => page.eval((g, p) => { localStorage.setItem('fp:megaport2027:guide', JSON.stringify(g)); FP.snapshot().picks.forEach((id) => FP.pick(id, false)); p.forEach((id) => FP.pick(id, true)); }, guide, picks);
  const mine = async () => { await page.eval(() => { document.getElementById('tabActs').click(); document.getElementById('tabMine').click(); }); };
  const copy = async () => {
    await mine();
    await page.eval(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (x) => { window.copied = x; } } }); document.getElementById('backupBtn').click(); });
    return page.until(() => window.copied);
  };
  const paste = async (link) => {
    await mine();
    await page.eval((x) => { document.getElementById('importBtn').click(); document.getElementById('importText').value = x; document.querySelector('[data-act="import"]').click(); }, link);
  };
  const toast = () => page.eval(() => document.getElementById('toast').textContent);
  try {
    const [a, b, c] = await page.eval(() => window.FP_GUIDES.list.filter((g) => (g.steps.length ?? g.steps) > 2).slice(0, 3).map((g) => g.id));
    const [x, y] = await page.eval(() => [...document.querySelectorAll('#grid .block')].slice(0, 2).map((e) => e.dataset.id));
    // 可以離線用了 is said once, after the welcome is closed, and would take the place of the messages looked for here.
    await page.until(() => { document.querySelector('#sheet:not([hidden]) .ghost, #sheet:not([hidden]) .primary')?.click(); return /可以離線用了/.test(document.getElementById('toast').textContent); }, { every: 300 });
    // Picks only.
    await set({}, [x]);
    const plain = await copy();
    assert.match(plain, /#p2-[0-9a-z]+-0-[0-9A-Za-z]{3}$/);
    // Guides only, nothing picked: there is something to back up all the same.
    await set({ [b]: 2, [a]: 1 }, []);
    await page.eval(() => { window.copied = ''; });
    const guidesOnly = await copy();
    assert.match(guidesOnly, /#p2-0-[0-9A-Za-z]{4}-[0-9A-Za-z]{3}$/, 'two characters per guide');
    await set({ [b]: 2, [a]: 1 }, [x]);
    await page.eval(() => { window.copied = ''; });
    const both = await copy();
    // A new phone: everything comes back, the last one listened to still last.
    await page.eval(() => ['guide', 'picks', 'seen-link'].forEach((k) => localStorage.removeItem(`fp:megaport2027:${k}`)));
    await page.goto(`${edge.url}?new${new URL(both).hash}`);
    await page.until(() => window.FP && FP.snapshot().picks.length === 1);
    assert.deepEqual(await heard(), [[b, 2], [a, 1]]);
    assert.match(await toast(), /已從連結還原 1 組和入坑指南的紀錄/);
    // Pasted where some was heard since: never less than what is there, and the one listened to here stays the latest.
    await set({ [a]: 2, [c]: 1 }, []);
    await paste(guidesOnly);
    assert.deepEqual(await heard(), [[b, 2], [a, 2], [c, 1]]);
    assert.match(await toast(), /已還原入坑指南的紀錄/);
    await paste(guidesOnly);
    assert.match(await toast(), /跟目前的一樣，不用還原/);
    // Other picks here: it asks, and 保留目前的 leaves the guides alone too (the link may be a friend's).
    await set({ [c]: 1 }, [y]);
    await paste(both);
    await page.until(() => document.querySelector('[data-act="use-link"]'));
    assert.match(await page.eval(() => document.getElementById('sheet').textContent), /入坑指南聽到哪裡也會一起帶過來/);
    await page.eval(() => document.querySelector('#sheet [data-act="close"]').click());
    assert.deepEqual(await heard(), [[c, 1]]);
    await paste(both);
    await page.until(() => document.querySelector('[data-act="use-link"]'));
    await page.eval(() => document.querySelector('[data-act="use-link"]').click());
    assert.deepEqual(await heard(), [[b, 2], [a, 1], [c, 1]]);
    assert.deepEqual(await page.eval(() => FP.snapshot().picks), [x]);
    // A link from before (#p1-…, picks only) still works and touches no guide.
    await set({ [c]: 1 }, []);
    await paste(plain.replace(/#p2-([0-9a-z]+)-.*/, '#p1-$1'));
    assert.deepEqual([await heard(), await page.eval(() => FP.snapshot().picks)], [[[c, 1]], [x]]);
    // Anything wrong with a link: nothing is restored, nothing here changes, and it says so.
    const [head, tok] = both.split('#');
    const flip = (q, k) => q.slice(0, k) + (q[k] === '1' ? '2' : '1') + q.slice(k + 1);
    const bad = [tok.slice(0, -1), tok.slice(0, -4), tok.slice(0, -6), tok.slice(3), `${tok}x`, tok.toLowerCase(), flip(tok, 4), flip(tok, tok.length - 5), flip(tok, tok.length - 1),
      'p2-', 'p2--', 'p2-0-0-000', '', 'hello', '../../<img src=x>', `p2-${'z'.repeat(5000)}-0-abc`].filter((q) => q !== tok).map((q) => `${head}#${q}`);
    bad.push('https://chiparashi.tw/vagabond2026/#p1-7w4g7y8', 'https://chiparashi.tw/vagabond2026/#p2-7w4g7y8-0-abc', 'p2-zz');
    await set({ [c]: 1 }, [y]);
    for (const q of bad) {
      await paste(q);
      assert.match(await page.eval(() => { const e = document.getElementById('importErr'); return e && !e.hidden ? e.textContent : ''; }), /不完整，或不是這個活動的.*原本的都還在/, q.slice(0, 80));
      assert.deepEqual([await heard(), await page.eval(() => FP.snapshot().picks)], [[[c, 1]], [y]], q.slice(0, 80));
      await page.eval(() => document.querySelector('#sheet [data-act="close"]').click());
    }
    await page.goto(`${edge.url}?cut#${tok.slice(0, -2)}`);
    await page.until(() => window.FP);
    assert.match(await page.eval(() => (document.getElementById('sheet').hidden ? '' : document.getElementById('sheet').textContent)), /沒有還原.*不完整，或不是這個活動的/s);
    assert.deepEqual([await heard(), await page.eval(() => FP.snapshot().picks)], [[[c, 1]], [y]]);
    // A step past the end of a guide counts as its last; a number nobody has is left out.
    assert.equal(await page.eval((id) => { localStorage.removeItem('fp:megaport2027:guide'); const g = window.FP_GUIDES.list.find((q) => q.id === id); const B = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'; const v = g.code * 16 + 15; window.FP_GUIDE.addToken(`ZZ${B[Math.floor(v / 62)]}${B[v % 62]}`); const h = JSON.parse(localStorage.getItem('fp:megaport2027:guide')); return Object.keys(h).join() === id && h[id] === (g.steps.length ?? g.steps); }, a), true);
    // Every guide there is comes back from its own two characters.
    const all = await page.eval(() => {
      const every = Object.fromEntries(window.FP_GUIDES.list.map((g) => [g.id, Math.max(g.steps.length ?? g.steps, 1)]));
      localStorage.setItem('fp:megaport2027:guide', JSON.stringify(every));
      const token = window.FP_GUIDE.toToken();
      localStorage.removeItem('fp:megaport2027:guide');
      window.FP_GUIDE.addToken(token);
      return { every: Object.entries(every), back: Object.entries(JSON.parse(localStorage.getItem('fp:megaport2027:guide'))), length: token.length };
    });
    assert.deepEqual(all.back, all.every);
    assert.equal(all.length, all.every.length * 2);
  } finally {
    await closePage(page);
    await edge.close();
  }
});

test('an old backup link on a later lineup: acts added, one cancelled, guides in another order, and it still means the same', { skip: SKIP }, async () => {
  const now = loadEvent('megaport2027');
  const later = structuredClone(now);
  // The newest act cancels, with its guide; two are announced; guides change places.
  const last = later.tryout.reduce((x, y) => (y.seq > x.seq ? y : x));
  const lastName = tryoutRows([last], later.lineup)[0].name;
  later.tryout = later.tryout.filter((r) => r !== last);
  later.lineup = later.lineup.filter((l) => ![].concat(last.lineup ?? []).includes(lineupId(l.page)));
  const gone = later.guides.lessons.find((g) => g.name === lastName);
  assert.ok(gone, lastName);
  keepGuides(later, (g) => g !== gone);
  later.guides.lessons.reverse();
  const seq = Math.max(...Object.values(later.codes.shows)) + 1;
  later.tryout.push(...['Newcomer One', 'Newcomer Two'].map((name, i) => ({ ...last, lineup: undefined, name, id: `act-new-${i}`, seq: seq + i, ...(i ? { day: 1, stage: 'DG', n: 9 } : {}) })));
  later.tryout.forEach((r) => { if (r.lineup === undefined) delete r.lineup; });
  delete later.tryout.at(-1).n; // a free place of its own
  const free = tryoutTimes(later.event.tryout);
  const used = new Set(later.tryout.slice(0, -1).map((r) => `${r.day}-${r.stage}-${r.n}`));
  const spot = [1, 2].flatMap((day) => later.event.tryout.stages.flatMap((s) => free.slots(day, s.id).map((_, i) => ({ day, stage: s.id, n: i + 1 })))).find((q) => !used.has(`${q.day}-${q.stage}-${q.n}`));
  Object.assign(later.tryout.at(-1), spot);
  const kept = later.guides.lessons.find((g) => g.name === 'Tempalay');
  later.guides.lessons.push({ ...structuredClone(kept), id: 'newcomer-one', name: 'Newcomer One' });
  later.codes = withCodes(later);
  assert.deepEqual(brokenCodes(now.codes, later.codes), []);

  const links = [];
  for (const [loaded, dir] of [[now, 'codes-now'], [later, 'codes-later']]) {
    const out = path.join(tmp, dir);
    buildEvent(loaded, { out, artifactOut: path.join(tmp, `${dir}-art`) });
    const srv = await serve({ root: out, port: 0 });
    const page = await open(`http://127.0.0.1:${srv.port}/megaport2027/${links[0] || ''}`, { ua: UA.iphone, standalone: true });
    try {
      if (!links.length) {
        links.push(await page.eval((id, guides) => {
          ['act-a0', id].forEach((q) => FP.pick(q, true));
          localStorage.setItem('fp:megaport2027:guide', JSON.stringify(guides));
          Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (q) => { window.copied = q; } } });
          document.getElementById('tabMine').click();
          document.getElementById('backupBtn').click();
          return new URL(window.copied).hash;
        }, last.id, { [gone.id]: 1, [kept.id]: 2 }));
      } else {
        assert.deepEqual(await page.eval(() => FP.snapshot().picks), ['act-a0'], `${lastName} is gone, and nobody took its place`);
        assert.deepEqual(await page.eval(() => JSON.parse(localStorage.getItem('fp:megaport2027:guide'))), { [kept.id]: 2 });
      }
    } finally { await closePage(page); await srv.close(); }
  }
});

test('入坑指南 at the top of 陣容: the guide being listened to, and one not heard yet, another each time it is opened', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'guide-rows');
  release2027(root, 'e2e-gr', 'gr');
  const edge = await edgeOf(root);
  const page = await open(edge.url, { ua: UA.iphone, standalone: true, seed: TRY_SEEN });
  try {
    const rows = () => page.eval(() => [...document.querySelectorAll('.gd-row')].map((r) => ({ id: r.querySelector('[data-guide]').dataset.guide, note: r.querySelector('small').textContent, button: r.querySelector('.gd-open').textContent })));
    const list = await page.eval(() => window.FP_GUIDES.list.map((g) => ({ id: g.id, n: g.steps.length ?? g.steps, unsure: !!g.unsure })));
    const good = list.filter((g) => g.n && !g.unsure).map((g) => g.id);
    const tab = (id) => page.eval((q) => document.getElementById(q).click(), id);
    const put = (heard) => page.eval((h) => localStorage.setItem('fp:megaport2027:guide', JSON.stringify(h)), heard);
    // Nothing started: one row, not heard yet; never the same one twice in a row.
    let last = null;
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
      await tab('tabActs');
      const r = await rows();
      assert.equal(r.length, 1);
      assert.equal(r[0].button, '不認識？');
      assert.ok(good.includes(r[0].id), `${r[0].id} has songs and is confirmed`);
      assert.notEqual(r[0].id, last);
      last = r[0].id;
      seen.add(last);
      await tab('tabMine');
    }
    assert.ok(seen.size > 3, `${seen.size} different ones in 12`);
    // Also after a reload, and when the app was left and opened again.
    await tab('tabActs');
    const before = (await rows())[0].id;
    await page.reload();
    await page.until(() => document.querySelector('.gd-row'));
    const after = (await rows())[0].id;
    assert.notEqual(after, before);
    await page.eval(() => { window.__fpSetVis('hidden'); window.__fpSetVis('visible'); });
    assert.notEqual((await rows())[0].id, after);
    // Two started, one finished: the one listened to last comes first, with how far; the other row is one not heard.
    const [a, b, c] = list.filter((g) => g.n > 2);
    await put({ [a.id]: 1, [b.id]: 2, [c.id]: c.n });
    await tab('tabMine');
    await tab('tabActs');
    let r = await rows();
    assert.deepEqual(r[0], { id: b.id, note: '聽到第 2 步', button: '繼續認識' });
    assert.equal(r.length, 2);
    assert.ok(![a.id, b.id, c.id].includes(r[1].id));
    // Listening on from the second row: back in 陣容 it has moved up, another one took its place, and focus is on it.
    const picked = r[1].id;
    await page.eval((id) => document.querySelector(`.gd-row [data-guide="${id}"]`).click(), picked);
    await page.until(() => document.querySelector('[data-gd="start"]'));
    for (const act of ['start', 'next', 'cover', 'back']) await page.eval((x) => document.querySelector(`[data-gd="${x}"]`).click(), act);
    await page.until(() => document.getElementById('gd').hidden);
    r = await rows();
    assert.equal(r[0].id, picked);
    assert.match(r[0].note, /^聽到第 1 步/);
    assert.ok(r.length === 2 && r[1].id !== picked && r[1].button === '不認識？');
    assert.equal(await page.eval(() => document.activeElement.dataset.guide), picked);
    // The name opens the act's card, by a tap and by a long press, like the list below; closed, focus is on the name again.
    const cardOf = () => page.eval(() => (document.getElementById('lpCard').hidden ? '' : document.querySelector('#lpCard').textContent));
    const nameAt = (n) => `.gd-row:nth-child(${n}) .gd-who`;
    const name = await page.eval((q) => document.querySelector(q).querySelector('b').textContent, nameAt(2));
    await page.eval(() => { if (!document.getElementById('sheet').hidden) document.querySelector('#sheet .primary').click(); });
    await page.until(() => document.getElementById('sheet').hidden);
    await sleep(400);
    for (const press of ['tap', 'longPress']) {
      await page[press](nameAt(2));
      await page.until(() => !document.getElementById('lpCard').hidden);
      await sleep(400);
      assert.ok((await cardOf()).includes(name), `${press}: the card of ${name}`);
      assert.equal(await page.eval(() => document.getElementById('gd').hidden), true);
      await page.eval(() => document.querySelector('[data-lp="close"]').click());
      await page.until(() => document.getElementById('lpCard').hidden);
    }
    // Every one finished: still a way in.
    await put(Object.fromEntries(list.map((g) => [g.id, Math.max(g.n, 1)])));
    await tab('tabMine');
    await tab('tabActs');
    r = await rows();
    assert.equal(r.length, 1);
    assert.match(r[0].button, /^再/);
  } finally {
    await closePage(page);
    await edge.close();
  }
});

test('認識演出者: from the card through every step to 「你現在認識 X 了」, adding the act there, and back where it was opened', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'guide');
  release2027(root, 'e2e-gd', 'gd');
  const edge = await edgeOf(root);
  const page = await open(edge.url, { ua: UA.iphone, standalone: true, seed: TRY_SEEN });
  try {
    const click = (sel) => page.eval((q) => { const e = document.querySelector(q); if (!e) throw new Error(`no ${q}`); e.click(); }, sel);
    const text = (sel) => page.eval((q) => document.querySelector(q)?.textContent.trim(), sel);
    const card = (name) => page.eval((n) => { [...document.querySelectorAll('.act')].find((a) => a.querySelector('b').textContent === n).querySelector('.act-open').click(); }, name);
    const cardOpen = () => page.until(() => !document.getElementById('lpCard').hidden && document.querySelector('#lpBio p'));
    const { guides: { lessons }, lineup, tryout } = loadEvent('megaport2027');
    const nameOf = (l) => guideName(l.name, new Set([...lineup, ...tryout].map((a) => a.name))); // as the site writes it
    const g = lessons[0];
    await click('#tabActs');
    assert.equal(await text('.gd-in-acts h2'), '入坑指南');
    // Only an act with a guide has the button, and it comes after the intro.
    const without = lessons.find((l) => l.id === 'hump-back').name; // every act may have one: this one's is taken out for a moment
    await page.eval((n) => { const { list } = window.FP_GUIDES; window.__kept = [list.findIndex((x) => x.name === n), list.find((x) => x.name === n)]; list.splice(window.__kept[0], 1); }, without);
    await card(without);
    await cardOpen();
    assert.equal(await page.eval(() => document.querySelector('.lp-card .gd-open')), null);
    await page.eval(() => { window.FP_GUIDES.list.splice(window.__kept[0], 0, window.__kept[1]); document.querySelector('[data-lp="close"]').click(); });
    await page.until(() => document.getElementById('lpCard').hidden);
    await card(g.name);
    await cardOpen();
    assert.equal(await text('.lp-card .gd-open'), '不認識？');
    assert.ok(await page.eval(() => document.querySelector('#lpBio').lastElementChild.matches('.gd-open')));
    await click('.lp-card .gd-open');
    await page.until(() => document.querySelector('.gd-steps'));
    assert.equal(await text('#gdTitle'), g.name);
    assert.equal(await page.eval(() => document.querySelectorAll('.gd-steps li').length), g.route.length);
    assert.equal(await page.eval(() => document.querySelector('.app').inert), true, 'the page behind is out of reach');
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.gd-side summary')].map((s) => s.textContent)), ['樂評和訪談', '來台演出', '風格', '成員']);
    // 返回 goes back to the card.
    await click('[data-gd="back"]');
    await cardOpen();
    await click('.lp-card .gd-open');
    await page.until(() => document.querySelector('[data-gd="start"]'));
    await click('[data-gd="start"]');
    for (const [i, r] of g.route.entries()) {
      assert.equal(await text('.gd-head h2'), r.step);
      assert.match(await page.eval(() => document.querySelector('.gd-player iframe').src), i === g.route.length - 1 ? /^https:\/\/open\.spotify\.com\/embed\/album\// : /^https:\/\/www\.youtube-nocookie\.com\/embed\//);
      assert.equal(await text('[data-gd="next"]'), i === g.route.length - 1 ? '聽完了' : '下一步');
      if (i === 2) { // left halfway: kept on the phone, and the button says so
        await click('[data-gd="cover"]');
        assert.equal(await page.eval(() => document.querySelectorAll('#gd iframe').length), 0, 'nothing plays on unseen');
        assert.equal(await text('[data-gd="start"]'), '從第 3 步繼續');
        assert.deepEqual(await page.eval(() => JSON.parse(localStorage.getItem('fp:megaport2027:guide'))), { [g.id]: 2 });
        await click('[data-gd="start"]');
      }
      await click('[data-gd="next"]');
    }
    assert.equal((await text('.gd-done h2')).replace(/\s/g, ' '), `你現在認識${g.name} 了`);
    assert.doesNotMatch(await page.eval(() => document.getElementById('gd').textContent), /入坑/);
    await click('[data-gd="pick"]');
    assert.equal(await text('.gd-pick'), '移除');
    assert.equal(await page.eval((n) => FP.picked(FP.showOf(n).id), g.name), true);
    await click('[data-gd="home"]');
    assert.deepEqual(await page.eval(() => [document.getElementById('gd').hidden, document.querySelector('.app').inert]), [true, false]);
    await page.until(() => document.getElementById('lpCard').hidden); // the card went away for the guide, and stays away
    // Gone through: the card no longer offers it (the list below still does); halfway, it says 繼續認識.
    await card(g.name);
    await cardOpen();
    assert.equal(await page.eval(() => document.querySelector('.lp-card .gd-open')), null);
    // The room under the last line is part of what scrolls (Safari leaves a card's own padding out of it).
    assert.deepEqual(await page.eval(() => { const c = document.getElementById('lpCard'); const b = document.getElementById('lpBio'); return [getComputedStyle(c).paddingBottom, getComputedStyle(b).paddingBottom, Math.round(c.scrollHeight - (b.offsetTop + b.offsetHeight))]; }), ['0px', '20px', 0]);
    await page.eval((id) => { document.querySelector('[data-lp="close"]').click(); localStorage.setItem('fp:megaport2027:guide', JSON.stringify({ [id]: 2 })); }, g.id);
    await page.until(() => document.getElementById('lpCard').hidden);
    await card(g.name);
    await cardOpen();
    assert.equal(await text('.lp-card .gd-open'), '繼續認識');
    await page.eval((id, n) => { document.querySelector('[data-lp="close"]').click(); localStorage.setItem('fp:megaport2027:guide', JSON.stringify({ [id]: n })); }, g.id, g.route.length);
    await page.until(() => document.getElementById('lpCard').hidden);
    // Every guide, with how far; one opened from there goes back there.
    await click('[data-guides]');
    assert.equal(await text('[data-gd="guide"][data-id="tempalay"] > small'), '聽過');
    await click(`[data-gd="guide"][data-id="${lessons.at(-1).id}"]`);
    await page.until(() => document.querySelector('.gd-steps'));
    await page.eval(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    assert.equal(await text('#gdTitle'), '認識演出者');
    await click('[data-gd="back"]');
    assert.equal(await page.eval(() => document.getElementById('gd').hidden), true);
    // Without a network the guide still opens; only the player needs one.
    await page.until(() => navigator.serviceWorker.controller !== null, { ms: 10000 });
    await edge.close();
    await page.reload();
    await page.until(() => document.querySelectorAll('#grid .block').length > 0);
    await page.eval(() => { Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }); });
    await click('#tabActs');
    const drawn = await page.eval(() => document.querySelector('.gd-row .gd-open').dataset.guide);
    await click('.gd-row .gd-open');
    await page.until(() => document.querySelector('.gd-steps'));
    await click('[data-gd="start"]');
    assert.equal(await text('.gd-off'), '沒有網路，連上後就能聽');
    assert.equal(await text('.gd-listen p'), lessons.find((l) => l.id === drawn).route[0].listen);
    // A name that ends in Chinese runs on into 了; one in Latin letters has a space there.
    const zh = lessons.findLast((l) => /[\u4e00-\u9fff]$/.test(nameOf(l)));
    await page.eval((id) => { sessionStorage.setItem('fp:megaport2027:guide-open', JSON.stringify({ id, view: 'done', i: 0, list: false })); }, zh.id);
    await page.reload();
    await page.until(() => document.querySelector('.gd-done h2'));
    assert.equal(await text('.gd-done h2'), `你現在認識${nameOf(zh)}了`);
    // Turned on its side, an album's player gets shorter and its name moves up with it.
    assert.equal(await page.eval(() => {
      const box = document.createElement('div');
      document.body.append(box);
      if (!window.FP_EMBED.render(box, { spotifyAlbum: '46yFYGF7mbFCnwQbMgetRp' }, { dry: true })) return 'no player';
      const { minHeight } = box.style;
      box.remove();
      return minHeight;
    }), '', 'one player: no height kept from the way the phone was held');
    await page.eval(() => sessionStorage.removeItem('fp:megaport2027:guide-open'));
    // In English only the guides written in English are offered, and one is English from the cover to the end.
    const { guides: all, guidesIn, artists } = loadEvent('megaport2027');
    const inEn = all.lessons.filter((x) => guidesIn.en[x.id]);
    const enno = inEn.find((x) => x.id === 'enno-cheng');
    await page.eval((id) => { localStorage.removeItem('fp:megaport2027:guide'); localStorage.setItem('fp:megaport2027:guide', JSON.stringify({ [id]: 1 })); localStorage.setItem('fp:megaport2027:lang', 'en'); }, enno.id);
    await page.reload();
    await page.until(() => document.querySelectorAll('#grid .block').length > 0);
    await click('#tabActs');
    assert.equal(await text('.gd-in-acts h2'), 'Artist guides');
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.gd-row')].slice(0, 1).map((r) => [r.querySelector('b').textContent, r.querySelector('small').textContent, r.querySelector('.gd-open').textContent])), [['Enno Cheng', 'At step 1', 'Continue']]);
    // An act's line and card use the English intro when there is one.
    assert.equal(await page.eval(() => [...document.querySelectorAll('.act')].find((a) => a.querySelector('b').textContent === 'Enno Cheng').querySelector('small').textContent), artists['鄭宜農'].bioEn.split('.')[0]);
    await card('Enno Cheng');
    await cardOpen();
    assert.equal(await text('#lpBio p'), artists['鄭宜農'].bioEn);
    // Two pages of one site: its name once, and a link to each that says what it is.
    assert.equal(await text('#lpBio .lp-src'), 'Sources: bamid.gov.tw (page 1, page 2), marieclaire.com.tw, megaportfest.com');
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('#lpBio .lp-src a')].map((x) => x.href)), artists['鄭宜農'].sources);
    await click('#lpBio .gd-open');
    await page.until(() => document.querySelector('.gd-src'));
    const words = () => page.eval(() => { const e = document.getElementById('gd').cloneNode(true); return e.textContent.replace(/\([^()]*\)|“[^”]*”/g, ''); });
    const cjk = /[㐀-鿿぀-ヿ]/;
    assert.doesNotMatch(await words(), cjk, 'the introduction');
    assert.equal(await text('.gd-go'), 'Continue at step 2');
    await sleep(320);
    await click('.gd-go');
    for (let i = 1; i < enno.route.length; i += 1) {
      await page.until((n) => document.querySelectorAll('.gd-prog .on').length === n, { args: [i + 1] });
      assert.doesNotMatch(await words(), cjk, `step ${i + 1}`);
      await sleep(320);
      await click('.gd-main .gd-go');
    }
    await page.until(() => document.querySelector('.gd-done'));
    assert.equal(await text('.gd-done h2'), 'Now you knowEnno Cheng');
    assert.doesNotMatch(await words(), cjk, 'the end');
    // A card shared by several performers names each of them in English.
    await click('[data-gd="home"]');
    await card('Cosmos People ft. Tarcy Su');
    await cardOpen();
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('[data-lp-tab]')].map((x) => x.textContent)), ['Cosmos People', 'Tarcy Su']);
    await click('[data-lp="close"]');
    // Japanese, picked in the header's own menu: the interface, names as on the festival's Japanese page (stages in
    // Chinese, acts by their English name), the intro and the guide.
    await page.eval(() => { const s = document.getElementById('langBtn'); s.value = 'ja'; s.dispatchEvent(new Event('change')); });
    await page.until(() => document.documentElement.lang === 'ja' && document.querySelectorAll('#grid .block').length > 0);
    assert.deepEqual(await page.eval(() => [document.getElementById('langBtn').value, document.querySelector('.sh b').textContent, document.getElementById('day1').textContent.trim(), document.getElementById('tabActs').textContent.trim()]), ['ja', '南霸天', '3/20 土', '出演者']);
    await click('#tabActs');
    assert.equal(await page.eval(() => [...document.querySelectorAll('.act')].find((a) => a.querySelector('b').textContent === 'Enno Cheng').querySelector('small').textContent), artists['鄭宜農'].bioJa.split('。')[0]);
    await card('Enno Cheng');
    await cardOpen();
    assert.equal(await text('#lpBio p'), artists['鄭宜農'].bioJa);
    assert.equal(await text('#lpBio .lp-src'), '出典：bamid.gov.tw（ページ1、ページ2）、marieclaire.com.tw、megaportfest.com');
    await click('[data-lp="close"]');
    await click('[data-guides]');
    await page.until(() => document.querySelector('.gd-list'));
    assert.equal(await page.eval(() => document.querySelectorAll('.gd-list button').length), Object.keys(guidesIn.ja).length);
    await sleep(320);
    await click(`[data-gd="guide"][data-id="${enno.id}"]`);
    await page.until(() => document.querySelector('.gd-src'));
    assert.equal(await text('.gd-sum p'), guidesIn.ja[enno.id].summary[0]);
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.gd-side h3')].map((x) => x.textContent)), ['順番に聴く', 'もっと知る']);
    await sleep(320);
    await click('[data-gd="back"]');
    await click('[data-gd="back"]');
    // Progress is one, whatever the language; a guide without English is still kept in the backup link.
    assert.deepEqual(await page.eval(() => JSON.parse(localStorage.getItem('fp:megaport2027:guide'))), { [enno.id]: enno.route.length });
  } finally {
    await page.eval(() => localStorage.clear()).catch(() => {});
    await closePage(page);
    await edge.close();
  }
});

test('認識演出者: an act without works of its own has only the introduction, on a phone and on a wide screen', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'guide-none');
  release2027(root, 'e2e-gn', 'gn');
  const { lessons } = loadEvent('megaport2027').guides;
  const g = lessons.find((l) => !l.route.length);
  const edge = await edgeOf(root);
  const page = await open(edge.url, { ua: UA.iphone, standalone: true });
  try {
    const click = (sel) => page.eval((q) => { const e = document.querySelector(q); if (!e) throw new Error(`no ${q}`); e.click(); }, sel);
    const text = (sel) => page.eval((q) => document.querySelector(q)?.textContent.trim(), sel);
    const row = `[data-gd="guide"][data-id="${g.id}"]`;
    const enter = async () => { await click('#tabActs'); await click('[data-guides]'); await click(row); await page.until(() => document.querySelector('.gd-src')); };
    await enter();
    assert.equal(await page.eval(() => document.querySelectorAll('.gd-steps, .gd-player').length), 0);
    assert.doesNotMatch(await text('.gd-side'), /一步一步聽|開始聽/);
    assert.equal(await text('[data-gd="start"]'), '看完了');
    await click('[data-gd="start"]');
    assert.match(await text('.gd-done h2'), /^你現在認識/);
    assert.equal(await text('.gd-pick'), '加入我的');
    await click('[data-gd="cover"]'); // and back to the introduction
    assert.equal(await text('[data-gd="start"]'), '看完了');
    await click('[data-gd="back"]');
    assert.equal(await text(`${row} > small`), '看過');
    // A reload on its last screen comes back to it.
    await click(row);
    await page.until(() => document.querySelector('[data-gd="start"]'));
    await click('[data-gd="start"]');
    await page.reload();
    await page.until(() => document.querySelector('.gd-done h2'));
    // Wide: the introduction on the left, adding the act on the right.
    await page.eval(() => { localStorage.removeItem('fp:megaport2027:guide'); sessionStorage.clear(); });
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await page.reload();
    await page.until(() => document.querySelectorAll('#grid .block').length > 0);
    await enter();
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('.gd-src, .gd-pick')].map((e) => e.getClientRects().length > 0)), [true, true]);
    assert.deepEqual(await page.eval(() => JSON.parse(localStorage.getItem('fp:megaport2027:guide'))), { [g.id]: 1 });
  } finally {
    await page.eval(() => localStorage.clear()).catch(() => {});
    await closePage(page);
    await edge.close();
  }
});

test('認識演出者: a guide that could not be fully confirmed says so in orange on every screen', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'guide-unsure');
  release2027(root, 'e2e-gu', 'gu');
  const { lessons } = loadEvent('megaport2027').guides;
  const g = lessons.find((l) => l.unsure && l.route.length);
  const edge = await edgeOf(root);
  const page = await open(edge.url, { ua: UA.iphone, standalone: true });
  try {
    const click = (sel) => page.eval((q) => { document.querySelector(q).click(); }, sel);
    const said = () => page.eval(() => [...document.querySelectorAll('.gd-pane .gd-unsure')].filter((e) => e.getClientRects().length).map((e) => e.textContent));
    await click('#tabActs');
    await click('[data-guides]');
    assert.equal(await page.eval(() => document.querySelectorAll('.gd-list .gd-unsure').length), lessons.filter((l) => l.unsure).length);
    await click(`[data-gd="guide"][data-id="${g.id}"]`);
    await page.until(() => document.querySelector('[data-gd="start"]'));
    assert.deepEqual(await said(), [`資料未完全確認${g.unsure}`]);
    // Readable on the page's own colour, in both themes.
    for (const theme of ['light', 'dark']) {
      const ratio = await page.eval((t) => {
        document.documentElement.dataset.theme = t;
        const lum = (e, k) => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = getComputedStyle(e)[k]; c.fillRect(0, 0, 1, 1); const [r, g2, b] = [...c.getImageData(0, 0, 1, 1).data].map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g2 + 0.0722 * b; };
        const [a, b] = [lum(document.querySelector('.gd-side .gd-unsure'), 'color'), lum(document.getElementById('gd'), 'backgroundColor')].sort((x, y) => y - x);
        return (a + 0.05) / (b + 0.05);
      }, theme);
      assert.ok(ratio >= 4.5, `${theme}: ${ratio}`);
    }
    await click('[data-gd="start"]');
    for (let i = 0; i < g.route.length; i++) {
      assert.deepEqual(await said(), ['資料未完全確認'], `step ${i + 1}`);
      await click('[data-gd="next"]');
    }
    assert.deepEqual(await said(), ['資料未完全確認'], 'the end');
  } finally {
    await page.eval(() => localStorage.clear()).catch(() => {});
    await closePage(page);
    await edge.close();
  }
});

test('認識演出者: a guide that cannot be loaded says so and can be tried again', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'guide-off');
  release2027(root, 'e2e-gx', 'gx');
  const dir = path.join(root, 'megaport2027', 'guides');
  fs.renameSync(dir, `${dir}-away`); // before the offline copy has them
  const edge = await edgeOf(root);
  const page = await open(edge.url);
  try {
    await page.eval(() => document.getElementById('tabActs').click());
    await page.eval(() => document.querySelector('.gd-row .gd-open').click());
    await page.until(() => document.querySelector('[data-gd="retry"]'));
    assert.match(await page.eval(() => document.getElementById('gd').textContent), /沒有載入成功/);
    fs.renameSync(`${dir}-away`, dir);
    await page.eval(() => document.querySelector('[data-gd="retry"]').click());
    await page.until(() => document.querySelector('.gd-steps'));
    await closePage(page);
  } finally { await edge.close(); }
});

test('認識演出者: 返回 from a guide still loading, or one that did not load, goes back to the list it was opened from', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'guide-back');
  release2027(root, 'e2e-gb', 'gb');
  const edge = await edgeOf(root);
  const page = await open(edge.url);
  try {
    const click = (sel) => page.eval((q) => document.querySelector(q).click(), sel);
    const inList = () => !document.getElementById('gd').hidden && !!document.querySelector('[data-gd="guide"]');
    // The guide's file arrives when the test says so, or not at all.
    await page.eval(() => { const real = window.fetch; window.fetch = (u, ...o) => (/guides\/tempalay/.test(String(u)) ? new Promise((ok, no) => { window.arrive = () => ok(real(u, ...o)); window.fail = () => no(new TypeError('no network')); }) : real(u, ...o)); });
    await click('#tabActs');
    await click('[data-guides]');
    await click('[data-gd="guide"][data-id="tempalay"]');
    await page.until(() => !!window.arrive && document.getElementById('gdTitle').textContent.startsWith('Tempalay'));
    await click('[data-gd="back"]');
    assert.equal(await page.eval(inList), true, 'still loading');
    await page.eval(() => window.arrive());
    await sleep(300);
    assert.equal(await page.eval(inList), true, 'and arriving late does not open it');
    await page.eval(() => { const real = window.fetch; window.fetch = (u, ...o) => (/guides\/sim/.test(String(u)) ? Promise.reject(new TypeError('no network')) : real(u, ...o)); });
    await click('[data-gd="guide"][data-id="sim"]');
    await page.until(() => document.querySelector('[data-gd="retry"]'));
    await click('[data-gd="back"]');
    assert.equal(await page.eval(inList), true, 'not loaded');
    await click('[data-gd="back"]');
    assert.equal(await page.eval(() => document.getElementById('gd').hidden), true, 'from the list, 返回 leaves');
    await closePage(page);
  } finally { await edge.close(); }
});

test('認識演出者: tapping 下一步 again and again never leaves the guide, from every way in; a new version, or a reload, comes back to the same step', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'guide-stay');
  release2027(root, 'e2e-g1', 'g1');
  const edge = await edgeOf(root);
  const page = await open(edge.url);
  try {
    const click = (sel) => page.eval((q) => { document.querySelector(q).click(); }, sel);
    const where = () => page.eval(() => { const g = document.getElementById('gd'); return g.hidden ? 'gone' : `${g.dataset.view} ${document.querySelector('.gd-head p')?.textContent || ''}`.trim(); });
    const inCard = async (sel) => { await page.eval((q) => { [...document.querySelectorAll('.act')].find((a) => a.querySelector('b').textContent === 'Tempalay').querySelector(q).click(); }, sel); await page.until(() => document.querySelector('.lp-card .gd-open')); await click('.lp-card .gd-open'); };
    const ways = {
      'top of 陣容': () => click('.gd-row .gd-open'),
      'every guide': async () => { await click('[data-guides]'); await click('[data-gd="guide"][data-id="tempalay"]'); },
      'the card': () => inCard('.act-open'),
    };
    await click('#tabActs');
    for (const [way, enter] of Object.entries(ways)) {
      await page.eval(() => localStorage.removeItem('fp:megaport2027:guide'));
      await enter();
      await page.until(() => document.querySelector('[data-gd="start"]'));
      const spot = await page.eval(() => { const r = document.querySelector('[data-gd="start"]').getBoundingClientRect(); return { x: r.right - 40, y: r.top + r.height / 2 }; });
      const n = await page.eval(() => document.querySelectorAll('.gd-steps li').length);
      for (let i = 0; i < n + 4; i++) {
        await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [spot] });
        await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await sleep(330);
      }
      assert.equal(await where(), 'done', way);
      await click('[data-gd="home"]');
      assert.equal(await where(), 'gone', way);
      await page.until(() => document.getElementById('lpCard').hidden);
    }
    // Halfway, a new version comes in while the app is in the background: the page reloads itself, back at the same step.
    await page.until(() => navigator.serviceWorker.controller !== null, { ms: 10000 });
    await page.reload(); // a first visit has no older version to leave: from the second on
    await page.until(() => document.querySelectorAll('#grid .block').length > 0);
    await click('#tabActs');
    await page.eval(() => localStorage.removeItem('fp:megaport2027:guide'));
    await click('.gd-row .gd-open');
    await page.until(() => document.querySelector('[data-gd="start"]'));
    await click('[data-gd="start"]');
    await click('[data-gd="next"]');
    const before = await where();
    assert.match(before, /^step .*第 2 步$/);
    release2027(root, 'e2e-g2', 'g2');
    await page.eval(() => navigator.serviceWorker.getRegistration().then((r) => r.update()).then(() => true));
    await page.until(async () => !!(await navigator.serviceWorker.getRegistration()).waiting, { ms: 15000 });
    await page.eval(() => window.__fpSetVis('hidden'));
    await page.until(() => window.__app === 'g2' && !document.getElementById('gd').hidden && document.querySelector('.gd-head'), { ms: 15000 });
    assert.equal(await where(), before);
    // Left on purpose: a reload does not bring it back.
    await click('[data-gd="cover"]');
    await click('[data-gd="back"]');
    await page.reload();
    await page.until(() => document.querySelectorAll('#grid .block').length > 0);
    await sleep(300);
    assert.equal(await where(), 'gone');
    await closePage(page);
  } finally { await edge.close(); }
});

/* ---------------- with a keyboard only ---------------- */
const KEYS = { Tab: 9, Enter: 13, Escape: 27, ' ': 32 };
async function press(page, key, { shift = false, times = 1 } = {}) {
  const k = { key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: KEYS[key], modifiers: shift ? 8 : 0 };
  for (let i = 0; i < times; i++) {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', ...k, ...(key === 'Enter' ? { text: '\r' } : key === ' ' ? { text: ' ' } : {}) });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
  }
}
// Tab (or Shift+Tab) until the focus is on the selector.
async function tabTo(page, sel, { shift = false, max = 200 } = {}) {
  for (let i = 0; i < max; i++) {
    if (await page.eval((q) => document.activeElement.matches(q), sel)) return;
    await press(page, 'Tab', { shift });
  }
  assert.fail(`Tab never reached ${sel}`);
}
// Tab all the way round, forwards and backwards: what had the focus outside the layer (the end of the page is the browser's own).
async function strays(page, layer) {
  const out = new Set();
  const inside = new Set();
  for (const shift of [false, true]) {
    for (let i = 0; i < 40; i++) {
      await press(page, 'Tab', { shift });
      const at = await page.eval((q) => { const a = document.activeElement; const name = a.id || a.className || a.tagName; return a === document.body || a === document.documentElement ? null : [!!a.closest(q), String(name)]; }, layer);
      if (at) (at[0] ? inside : out).add(at[1]);
    }
  }
  assert.ok(inside.size, `something in ${layer} takes the focus`);
  return [...out];
}
const shownLayer = (id) => `!document.getElementById('${id}').hidden`;
const goneLayer = (id) => `document.getElementById('${id}').hidden`;
const focusOn = (page) => page.eval(() => { const a = document.activeElement; return a.closest('[data-id]')?.dataset.id || a.id || a.className || a.tagName; });

test('keyboard only: the card opens from the timetable with Shift+Enter, Tab stays in it, and closing goes back to the same set', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${SLUG}/`, { width: 1100, height: 800, mobile: false });
  await page.send('Network.setBlockedURLs', { urls: PLAYER_HOSTS });
  await tabTo(page, '.block');
  assert.match(await page.eval(`document.getElementById('toast').textContent`), /Shift \+ Enter/, 'the keys are said when the keyboard gets there');
  await tabTo(page, '.block[data-id="d1-ano"]');
  await press(page, 'Enter', { shift: true });
  await page.until(shownLayer('lpCard'));
  assert.equal(await page.eval(`FP.snapshot().picks.length`), 0, 'opening the card picks nothing');
  assert.deepEqual(await strays(page, '#lpCard'), []);
  // Pick and drop it in the card: the focus stays on the button that changed.
  await tabTo(page, '#lpCard [data-lp-act="add"]');
  await press(page, 'Enter');
  assert.equal(await page.eval(`document.activeElement.dataset.lpAct`), 'remove');
  await press(page, ' ');
  assert.equal(await page.eval(`document.activeElement.dataset.lpAct`), 'add');
  // The close button is seen when the keyboard reaches it, and works.
  await tabTo(page, '#lpCard [data-lp="close"]');
  assert.ok(await page.eval(`document.activeElement.getBoundingClientRect().height > 20`));
  await press(page, 'Enter');
  await page.until(goneLayer('lpCard'));
  assert.deepEqual([await focusOn(page), await page.eval(`document.querySelector('.app').inert`), await page.eval(`document.activeElement.matches(':focus-visible')`)], ['d1-ano', false, true]);
  // Enter alone still picks, as a tap does; Esc closes the card too.
  await press(page, 'Enter');
  assert.deepEqual(await page.eval(`FP.snapshot().picks`), ['d1-ano']);
  await press(page, 'Enter', { shift: true });
  await page.until(shownLayer('lpCard'));
  await press(page, 'Escape');
  await page.until(goneLayer('lpCard'));
  assert.equal(await focusOn(page), 'd1-ano');

  // 我的: a row opens its card with Enter; taken out from there, the focus goes to the tab, not to the top of the page.
  await tabTo(page, '#tabMine');
  await press(page, 'Enter');
  await tabTo(page, '.item[data-id="d1-ano"]', { shift: true });
  await press(page, 'Enter');
  await page.until(shownLayer('lpCard'));
  await press(page, 'Escape');
  await page.until(goneLayer('lpCard'));
  assert.equal(await focusOn(page), 'd1-ano');
  await press(page, ' ');
  await page.until(shownLayer('lpCard'));
  await tabTo(page, '#lpCard [data-lp-act="remove"]');
  await press(page, 'Enter');
  await press(page, 'Escape');
  await page.until(goneLayer('lpCard'));
  assert.equal(await focusOn(page), 'tabMine');
  await closePage(page);
  await main.close();
});

test('keyboard only: search, the draw, 關於 and the links page keep Tab inside, and give the focus back', { skip: SKIP }, async () => {
  const main = await origin();
  const page = await open(`${main.base}/${SLUG}/`, { width: 1100, height: 800, mobile: false, seed: { [`fp:${SLUG}:picks`]: JSON.stringify({ v: 1, picks: ['d1-sunny-day-service', 'd1-ggteens'], prefs: [], t: 1 }) } });
  await tabTo(page, '#searchBtn');
  await press(page, 'Enter');
  await page.until(shownLayer('sp'));
  await page.type('ano');
  assert.deepEqual(await strays(page, '#sp'), []);
  await press(page, 'Escape');
  assert.equal(await focusOn(page), 'searchBtn');
  await press(page, 'Enter');
  await page.type('ano');
  await press(page, 'Enter');
  assert.deepEqual([await page.eval(goneLayer('sp')), await focusOn(page)], [true, 'd1-ano'], 'a result: on that set');

  await tabTo(page, '#mapBtn');
  await press(page, 'Enter');
  await page.until(() => !document.querySelector('.mv').hidden);
  assert.deepEqual(await strays(page, '.mv'), []);
  await press(page, 'Escape');
  assert.equal(await focusOn(page), 'mapBtn');

  await tabTo(page, '#tabMine', { shift: true });
  await press(page, 'Enter');
  await tabTo(page, '.draw', { shift: true });
  await press(page, 'Enter');
  await page.until(shownLayer('sheet'));
  assert.deepEqual(await strays(page, '#sheet'), []);
  await press(page, 'Escape');
  assert.equal(await page.eval(`document.activeElement.className`), 'draw');
  await press(page, 'Enter');
  await press(page, 'Enter'); // 抽！
  await page.until(() => document.activeElement.dataset.act === 'accept', { ms: 15000 });
  await press(page, 'Enter');
  // 我的 is drawn again: 🎲 抽 is now 重新選擇.
  assert.deepEqual([await page.eval(goneLayer('sheet')), await page.eval(`document.activeElement.className`)], [true, 'redo']);
  await tabTo(page, '#aboutBtn');
  await press(page, 'Enter');
  await page.until(shownLayer('sheet'));
  assert.deepEqual(await strays(page, '#sheet'), []);
  await press(page, 'Escape');
  assert.equal(await focusOn(page), 'aboutBtn');
  await closePage(page);
  await main.close();
});

test('keyboard only: a stage on the map opens with Enter, on into what is next there, and back to the map button', { skip: SKIP }, async () => {
  const { at } = await pictureServer();
  const root = path.join(tmp, 'keys-map');
  theirSite(root, 'e2e-keys-map', at, ['map', 'day_1']);
  const main = await serve({ root, port: 0 });
  try {
    const page = await open(`http://127.0.0.1:${main.port}/${MP}/`, { time: '2026-03-21T15:00:00+08:00', width: 1100, height: 800, mobile: false });
    await tabTo(page, '#mapBtn');
    await press(page, 'Enter');
    await page.until(() => document.getElementById('mvImg').naturalWidth > 0 && document.getElementById('mvPan').style.visibility !== 'hidden');
    assert.deepEqual(await strays(page, '.mv'), []);
    await tabTo(page, '[data-spot="SO"]');
    await press(page, 'Enter');
    assert.ok(await page.eval(() => !document.getElementById('mvPop').hidden && document.getElementById('mvPop').contains(document.activeElement)));
    const id = await page.eval(`document.activeElement.dataset.go`);
    await press(page, 'Enter');
    assert.deepEqual([await page.eval(`document.querySelector('.mv').hidden`), await focusOn(page)], [true, id], 'on that set in the timetable');
    await tabTo(page, '#mapBtn');
    await press(page, 'Enter');
    await tabTo(page, '[data-mv-close]');
    await press(page, 'Enter');
    assert.equal(await focusOn(page), 'mapBtn');
    await closePage(page);
  } finally { await main.close(); }
});

test('keyboard only, megaport2027: the walkthrough, a clash in 我的, and a guide opened from a card come back to where they started', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'keys-2027');
  build('megaport2027', { out: root, artifactOut: `${root}-art` });
  const main = await serve({ root, port: 0 });
  const url = `http://127.0.0.1:${main.port}/megaport2027/`;
  try {
    const first = await open(url, { width: 1100, height: 800, mobile: false, onboard: true });
    await first.until(shownLayer('sheet'));
    assert.deepEqual(await strays(first, '#sheet'), []);
    await closePage(first);

    const sets = tryoutPlanner(loadEvent('megaport2027')).schedule;
    const day1 = sets.filter((s) => s.day === 1);
    const [a, b] = day1.flatMap((x) => day1.filter((y) => y.stage !== x.stage && y.start === x.start).map((y) => [x, y]))[0];
    const page = await open(url, { width: 1100, height: 800, mobile: false, seed: { ...TRY_SEEN, 'fp:megaport2027:picks': JSON.stringify({ v: 1, picks: [a.id, b.id], prefs: [], t: 1, tbc: true }) } });
    await page.send('Network.setBlockedURLs', { urls: PLAYER_HOSTS });
    await tabTo(page, '#tabMine');
    await press(page, 'Enter');
    await tabTo(page, `.item[data-id="${b.id}"]`, { shift: true });
    await press(page, 'Enter'); // chosen
    assert.deepEqual([await focusOn(page), await page.eval(`document.activeElement.getAttribute('aria-checked')`)], [b.id, 'true']);
    await press(page, 'Enter', { shift: true });
    await page.until(shownLayer('lpCard'));
    await press(page, 'Escape');
    await page.until(goneLayer('lpCard'));
    assert.deepEqual([await focusOn(page), await page.eval(`document.activeElement.getAttribute('aria-checked')`)], [b.id, 'true'], 'the choice stands');

    // 陣容 → the card → its guide → back to the card → back to the act.
    await tabTo(page, '#tabActs');
    await press(page, 'Enter');
    const act = await page.eval(() => [...document.querySelectorAll('.act')].find((x) => x.querySelector('b').textContent === 'Tempalay').dataset.id);
    await tabTo(page, `.act[data-id="${act}"] .act-open`, { shift: true });
    await press(page, 'Enter');
    await page.until(shownLayer('lpCard'));
    await tabTo(page, '#lpCard [data-guide]');
    await press(page, 'Enter');
    await page.until(() => document.querySelector('[data-gd="start"]'));
    await page.until(goneLayer('lpCard'));
    assert.deepEqual(await strays(page, '#gd'), []);
    await press(page, 'Escape');
    await page.until(shownLayer('lpCard'));
    assert.deepEqual(await strays(page, '#lpCard'), []);
    await press(page, 'Escape');
    await page.until(goneLayer('lpCard'));
    assert.equal(await focusOn(page), act);
    await closePage(page);
  } finally { await main.close(); }
});

test('keyboard only, the lineup page: Tab stays in the card, and closing goes back to the act', { skip: SKIP }, async () => {
  const root = path.join(tmp, 'keys-lineup');
  buildEvent(lineupEvent(), { out: root, artifactOut: `${root}-art` });
  const main = await serve({ root, port: 0 });
  try {
    const page = await open(`http://127.0.0.1:${main.port}/megaport2027/`, { width: 1100, height: 800, mobile: false, ready: () => document.querySelectorAll('.lu-tile').length > 0 });
    await tabTo(page, '.lu-tile[data-i="1"] .lu-open');
    await press(page, 'Enter');
    await page.until(shownLayer('lpCard'));
    assert.deepEqual(await strays(page, '#lpCard'), []);
    await press(page, 'Escape');
    await page.until(goneLayer('lpCard'));
    assert.equal(await page.eval(`document.activeElement.closest('.lu-tile').dataset.i`), '1');
    await closePage(page);
  } finally { await main.close(); }
});
