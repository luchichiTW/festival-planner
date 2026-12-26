// Making your own (README 「自己做一個」): what stops a wrong timetable, and that a right one becomes a whole planner. Runs in
// a copy of the repo, as other people have it. The festival is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../scripts/validate.mjs';
import { checkTimetable, compareReadings, secondReading } from '../scripts/lib/timetable.mjs';
import { launch, sleep } from '../scripts/lib/chrome.mjs';
import { serve } from '../scripts/serve.mjs';

const good = () => ({
  slug: 'treefest2027', name: '榕樹音樂祭 2027', place: '虛構公園', dates: ['2027-05-01', '2027-05-02'],
  stages: ['海堤舞台', '榕樹舞台'],
  counts: [{ day: 1, stage: '海堤舞台', n: 2 }, { day: 1, stage: '榕樹舞台', n: 1 }, { day: 2, stage: '海堤舞台', n: 1 }, { day: 2, stage: '榕樹舞台', n: 0 }],
  names: ['晚風郵局', 'Paper Lantern Club', '林一二', '二手太陽'],
  shows: [
    { day: 1, stage: '海堤舞台', start: '13:00', end: '13:40', end_written: true, name: '晚風郵局' },
    { day: 1, stage: '海堤舞台', start: '14:00', end: '14:50', end_written: false, name: 'Paper Lantern Club' },
    { day: 1, stage: '榕樹舞台', start: '13:20', end: '14:10', end_written: true, name: '二手太陽 ft. 林一二' },
    { day: 2, stage: '海堤舞台', start: '15:00', end: '15:40', end_written: true, name: '二手太陽' },
  ],
});
const reading = (d) => d.shows.map(({ end_written, ...s }) => s);

let repo;
before(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-own-'));
  for (const d of ['core', 'scripts', 'site', 'events/megaport2027', 'package.json']) fs.cpSync(path.join(ROOT, d), path.join(repo, d), { recursive: true });
});
after(() => fs.rmSync(repo, { recursive: true, force: true }));
const run = (d, second, ...flags) => {
  fs.writeFileSync(path.join(repo, 'timetable.json'), JSON.stringify(d));
  if (second) fs.writeFileSync(path.join(repo, 'second.json'), JSON.stringify(second));
  const r = spawnSync('node', ['scripts/new-event.mjs', 'timetable.json', ...(second ? ['second.json'] : []), ...flags], { cwd: repo, encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
};
const made = (f) => path.join(repo, 'events', 'treefest2027', f);
const json = (f) => JSON.parse(fs.readFileSync(made(f), 'utf8'));

test('a right timetable passes; each kind of mistake is named', () => {
  const ok = checkTimetable(good());
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.shows.length, 4);
  assert.ok(ok.ask.some((m) => /^1 場的結束時間/.test(m)), 'the estimated end is passed on');
  const cases = [
    ['a show left out', (d) => { d.shows.pop(); }, /先數到 1 格，但寫了 0 場/],
    ['a stage not counted', (d) => { d.counts.pop(); }, /counts 沒有第 2 天「榕樹舞台」/],
    ['two at once on a stage', (d) => { d.shows[1].start = '13:30'; }, /時間重疊/],
    ['a time that is none', (d) => { d.shows[0].start = '13:60'; }, /HH:MM/],
    ['past midnight', (d) => { d.shows[1].end = '00:30'; }, /過半夜/],
    ['a stage nobody listed', (d) => { d.shows[0].stage = '海提舞台'; }, /沒有「海提舞台」/],
    ['a day too many', (d) => { d.shows[0].day = 3; }, /day 要是 1 到 2/],
    ['a letter misread', (d) => { d.shows[0].name = '晚風郵同'; }, /官方名單沒有「晚風郵同」/],
    ['one of two misread', (d) => { d.shows[2].name = '二手太陽 ft. 林一三'; }, /官方名單沒有「林一三」/],
    ['a listed act missing', (d) => { d.names.push('夜車往東'); }, /官方名單有「夜車往東」/],
    ['code in a name', (d) => { d.shows[0].name = '<img src=x onerror=alert(1)>'; }, /不能有網址、< > 或 &amp;/],
    ['& written as code', (d) => { d.shows[0].name = 'River &amp; Rust'; }, /&amp; 這種代碼/],
    ['code in a stage', (d) => { d.stages[0] = '<b>海堤</b>'; }, /stages 要有/],
    ['an address for a festival name', (d) => { d.name = 'https://example.com'; }, /name 要是活動名稱/],
    ['days out of order', (d) => { d.dates.reverse(); }, /先後排/],
    ['a bad slug', (d) => { d.slug = '../megaport2027'; }, /slug 要是/],
    ['nothing at all', (d) => { for (const k of Object.keys(d)) delete d[k]; }, /沒有任何演出/],
  ];
  for (const [what, breakIt, want] of cases) {
    const d = good();
    breakIt(d);
    const { errors } = checkTimetable(d);
    assert.ok(errors.some((m) => want.test(m)), `${what}: ${JSON.stringify(errors)}`);
  }
  const bare = good();
  delete bare.names;
  assert.ok(checkTimetable(bare).ask.some((m) => /沒有官方的文字名單/.test(m)), 'no list: the person is asked to look at the names');
});

test('two readings: a difference names the cell and never says what the other one read', () => {
  const d = good();
  assert.deepEqual(compareReadings(d.shows, reading(d)), []);
  assert.deepEqual(compareReadings(d.shows, reading(d).map((s) => ({ ...s, name: ` ${s.name.toUpperCase()}` }))), [], 'spaces and capitals are not a difference');
  assert.deepEqual(compareReadings([{ ...d.shows[0], name: 'River & Rust' }], [{ ...reading(d)[0], name: 'River &amp; Rust' }]), [], 'nor is & written as &amp;');
  const other = reading(d);
  other[0].name = '晚風部局';
  other[1].end = '15:00';
  other[3].start = '15:10';
  const rows = compareReadings(d.shows, other);
  assert.deepEqual(rows, [
    '第 1 天「海堤舞台」13:00 那一格：兩次讀的名稱不一樣', '第 1 天「海堤舞台」14:00 那一格：兩次讀的結束時間不一樣',
    '第 2 天「海堤舞台」15:00 那一格：只有第一次讀到', '第 2 天「海堤舞台」15:10 那一格：只有第二次讀到',
  ]);
  assert.doesNotMatch(rows.join(), /晚風|15:00–/, 'neither name is given away');
  for (const nothing of [[], null, {}, 'x']) assert.equal(compareReadings(d.shows, nothing).length, 1);
});

test('the text for the second reading holds the days and stages, and nothing the first one read', () => {
  const text = secondReading(good());
  for (const s of ['2027-05-02 是 day 2', '「榕樹舞台」', 'second.json']) assert.ok(text.includes(s), s);
  for (const s of good().shows) assert.ok(!text.includes(s.name), s.name);
  assert.match(secondReading({ ...good(), minutes: 40 }), /就算 40 分鐘/);
});

test('nothing is built before both readings agree', () => {
  const first = run(good());
  assert.equal(first.code, 1);
  assert.match(first.out, /還要第二次/);
  assert.ok(first.out.includes(secondReading(good())));
  const other = reading(good());
  other[0].name = '晚風部局';
  const differ = run(good(), other);
  assert.equal(differ.code, 1);
  assert.match(differ.out, /13:00 那一格：兩次讀的名稱不一樣/);
  // Many differences: the picture is too small to read. The AI asks for a better one instead of guessing cell by cell.
  const many = good();
  delete many.names;
  many.shows = [...'甲乙丙丁戊己庚'].map((name, i) => ({ day: 1, stage: '海堤舞台', start: `1${i}:00`, end: `1${i}:40`, end_written: true, name }));
  many.counts.forEach((c, i) => { c.n = i ? 0 : 7; });
  const blurred = run(many, reading(many).map((s) => ({ ...s, name: `${s.name}？` })));
  assert.equal(blurred.code, 1);
  assert.match(blurred.out, /有 7 格不一樣，圖可能太小或太糊[\s\S]*更大、更清楚的圖/);
  for (const d of ['events/treefest2027', 'dist', 'dist-artifact']) assert.equal(fs.existsSync(path.join(repo, d)), false, d);
});

test('both readings agree: the planner, on the same code as ours, for an address of its own', () => {
  const r = run(good(), reading(good()));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /共 4 場/);
  assert.match(r.out, /1 場的結束時間圖上沒有寫/);
  const site = path.join(repo, 'dist', 'treefest2027');
  assert.equal(fs.readFileSync(path.join(site, 'app.js'), 'utf8'), fs.readFileSync(path.join(ROOT, 'core', 'app.js'), 'utf8'));
  assert.ok(fs.existsSync(path.join(site, 'sw.js')) && fs.existsSync(path.join(repo, 'dist-artifact', 'treefest2027', 'index.html')));
  const page = JSON.parse(/window\.FP_EVENT = (\{[\s\S]*?\});\n/.exec(fs.readFileSync(path.join(site, 'data.js'), 'utf8'))[1]);
  assert.equal(page.own, true);
  assert.equal(page.subtitle, '5.1–2 虛構公園');
  assert.deepEqual(page.wordmark, { text: '榕樹音樂祭', sub: '2027' });
  assert.match(page.sourceNote, /由 AI 讀官方公布的圖片整理.*以主辦方公告為準.*1 場，結束時間是估的/);
  assert.equal(page.about.privacyHtml, undefined, 'our privacy page does not speak for theirs');
  assert.doesNotMatch(JSON.stringify(page.about), /Cloudflare|YouTube|chiparashi/);
  assert.doesNotMatch(JSON.stringify(page), /大港|megaport/i, 'nothing left of the event the look comes from');
  assert.deepEqual(json('data/schedule.json').map((s) => s.stage), ['S1', 'S1', 'S2', 'S1']);
});

test('a new time keeps the set and its number; a new set gets a number of its own', () => {
  const was = new Map(json('data/schedule.json').map((s) => [s.name, s]));
  const d = good();
  d.shows[0].start = '12:30';
  d.shows[0].end = '13:10';
  d.shows.unshift({ day: 1, stage: '海堤舞台', start: '12:00', end: '12:30', end_written: true, name: '夜車往東' });
  d.names.push('夜車往東');
  d.counts[0].n = 3;
  const r = run(d, null, '--one-read');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /只讀過一次/);
  const now = new Map(json('data/schedule.json').map((s) => [s.name, s]));
  for (const [name, s] of was) assert.deepEqual([now.get(name).id, now.get(name).seq], [s.id, s.seq], name);
  assert.equal(now.get('夜車往東').seq, 4);
  assert.equal(now.get('晚風郵局').start, '12:30');
});

test("one of our events is never overwritten; a slug that cannot be used leaves nothing behind", () => {
  const file = path.join(repo, 'events', 'megaport2027', 'event.json');
  const before = fs.readFileSync(file, 'utf8');
  for (const [slug, want] of [['megaport2027', /已經有了/], ['claude', /會蓋到首頁/], ['tree', /開頭相同/]]) {
    const r = run({ ...good(), slug }, reading(good()));
    assert.equal(r.code, 1, slug);
    assert.match(r.out, want, slug);
    if (slug !== 'megaport2027') assert.equal(fs.existsSync(path.join(repo, 'events', slug)), false, slug);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('build.mjs own: only the planners made there, and a page that goes to them', () => {
  fs.rmSync(path.join(repo, 'dist'), { recursive: true, force: true });
  const r = spawnSync('node', ['scripts/build.mjs', 'own'], { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(path.join(repo, 'dist'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name), ['treefest2027']);
  const html = fs.readFileSync(path.join(repo, 'dist', 'index.html'), 'utf8');
  assert.match(html, /http-equiv="refresh" content="0; url=treefest2027\/"/);
  assert.match(html, /<a href="treefest2027\/">榕樹音樂祭 2027<\/a>/);
});

test('on a phone, at someone else\'s address: pick, clash, reload without a connection; nothing about intros or our site', { skip: process.env.FP_E2E === '0' }, async () => {
  // GitHub Pages: https://<account>.github.io/<repo>/<slug>/
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-own-pages-'));
  fs.cpSync(path.join(repo, 'dist'), path.join(root, 'my-planner'), { recursive: true });
  fs.mkdirSync(path.join(root, 'art'));
  fs.writeFileSync(path.join(root, 'art', 'index.html'), `<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width"></head><body>${fs.readFileSync(path.join(repo, 'dist-artifact', 'treefest2027', 'index.html'), 'utf8')}</body></html>`);
  const server = await serve({ root, port: 0 });
  const base = `${server.url}/`;
  let chrome;
  try {
    chrome = await launch();
    const page = await chrome.newPage();
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await page.send('Network.enable');
    await page.goto(`${base}my-planner/`);
    await page.until(() => location.pathname === '/my-planner/treefest2027/' && !document.getElementById('sheet').hidden);
    const text = (id) => page.eval((x) => document.getElementById(x).innerText, id);
    assert.match(await text('sheet'), /行程與時刻表/, 'the walkthrough starts here: there is no intro to long-press for, and no map');
    assert.doesNotMatch(await text('sheet'), /地圖|試聽|介紹/);
    await page.eval(() => document.querySelector('[data-act="ob-leave"]').click());
    await page.until(() => !!document.querySelector('[data-act="ob-done"], [data-act="close"]'));
    await page.eval(() => document.querySelector('[data-act="ob-done"], [data-act="close"]').click());
    await page.until(() => document.getElementById('sheet').hidden);

    await page.longPress('.block');
    await page.until(() => !document.getElementById('lpCard').hidden);
    assert.match(await text('lpCard'), /夜車往東[\s\S]*加入我的/);
    assert.doesNotMatch(await text('lpCard'), /沒有找到/);
    await page.eval(() => document.querySelector('[data-lp="close"]').click());
    await sleep(400);
    for (const name of ['Paper Lantern Club', '二手太陽 ft. 林一二']) await page.eval((n) => [...document.querySelectorAll('.block')].find((b) => b.getAttribute('aria-label').startsWith(n)).click(), name);
    await page.eval(() => document.getElementById('tabMine').click());
    assert.match(await text('mineIn'), /時間撞場，選一組[\s\S]*由 AI 讀官方公布的圖片整理/);
    assert.equal(await page.eval(() => !!document.getElementById('privacyBtn')), false);
    await page.eval(() => document.getElementById('aboutBtn').click());
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('#sheet a')].map((a) => a.href)), ['https://chiparashi.tw/claude/']);
    assert.equal(await page.eval(() => !!document.querySelector('#sheet [data-act="privacy"]')), false);

    // A festival with a long name still fits the phone, and its header stays as low as any other.
    const fits = await page.eval(() => {
      const top = document.querySelector('.top');
      document.getElementById('wordmarkText').textContent = '一個名字很長的海邊山邊音樂祭';
      return [document.documentElement.scrollWidth, top.offsetHeight];
    });
    assert.equal(fits[0], 390);
    assert.ok(fits[1] < 90, `header ${fits[1]}px`);

    await page.eval(() => navigator.serviceWorker.ready.then(() => true));
    await page.until(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).length))).some((n) => n > 5));
    await page.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await server.close();
    await page.reload();
    await page.until(() => document.querySelectorAll('.block').length === 4);
    assert.equal(await page.eval(() => JSON.parse(localStorage.getItem('fp:treefest2027:picks')).picks.length), 2, 'the picks are still there');
    const asked = page.events.filter((m) => m.method === 'Network.requestWillBeSent').map((m) => m.params.request.url).filter((u) => !u.startsWith(base) && !u.startsWith('data:'));
    assert.deepEqual(asked, [], 'nothing from another site');
  } finally { await chrome?.close(); await server.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
