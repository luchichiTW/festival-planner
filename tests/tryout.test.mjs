// The planner on a sample layout, while a festival has announced its acts but not their stages or times (event.json
// "tryout" and data/tryout.json): what the data may say, what the page tells readers without JavaScript, and how the
// layout follows the festival's lineup page without moving anyone's picks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { loadEvent, validate, lineupId, tryoutRows } from '../scripts/validate.mjs';
import { buildEvent, buildSite, tryoutPlanner } from '../scripts/build.mjs';
import { syncTryout } from '../scripts/lineup.mjs';
import { withCodes } from '../scripts/lib/codes.mjs';

const SLUG = 'megaport2027';
const clone = (o) => JSON.parse(JSON.stringify(o));
// Every element marked data-nosnippet, by id, and the ones that show a set's time. Google takes it on span, div and section.
const noSnippet = (html) => [...html.matchAll(/<(\w+)([^>]*)\sdata-nosnippet(?=[\s>])[^>]*>/g)].map((m) => { assert.match(m[1], /^(span|div|section)$/); return /\sid="([^"]+)"/.exec(m[0])[1]; }).sort();
const TIMED = ['lpCard', 'mineView', 'pickView', 'sheet', 'spRes'];
const CLOCK = /\b\d{1,2}[:：]\d{2}\b/;

test('the sample layout validates, and says no clock time', () => {
  const e = loadEvent(SLUG);
  assert.equal(e.event.status, 'lineup');
  assert.deepEqual(validate(e).errors, []);
  const errs = (change) => { const c = clone(e); change(c); return validate(c).errors.join('\n'); };
  assert.match(errs((c) => { c.tryout[0].start = '18:00'; }), /不收 start/);
  assert.match(errs((c) => { c.event.tryout.days[0].start = '12:00'; }), /時間還沒公布/);
  assert.match(errs((c) => { c.tryout[1].id = c.tryout[0].id; }), /id 重複/);
  assert.match(errs((c) => { c.tryout[1].seq = c.tryout[0].seq; }), /seq .*重複/);
  assert.match(errs((c) => { Object.assign(c.tryout[1], { day: c.tryout[0].day, stage: c.tryout[0].stage, n: c.tryout[0].n }); }), /第 \d+ 個 重複/);
  assert.match(errs((c) => { c.tryout[0].stage = 'ZZ'; }), /tryout\.stages/);
  assert.match(errs((c) => { c.tryout[0].day = 9; }), /tryout\.days/);
  assert.match(errs((c) => { delete c.event.tryout.stagesFrom; }), /stagesFrom/);
  assert.match(errs((c) => { c.event.tryout.timesFrom = 'nope'; }), /timesFrom/);
  assert.match(errs((c) => { c.event.tryout.timesFrom = SLUG; }), /timesFrom/, 'an event with a timetable');
  assert.match(errs((c) => { c.tryout[0].n = 15; }), /只有 \d+ 個時段/);
  assert.match(errs((c) => { const i = c.tryout.findIndex((r) => typeof r.lineup === 'string'); c.tryout.splice(i, 1); }), /示範排法裡沒有這組/);
  assert.match(errs((c) => { c.artists['鄭宜農 Enno Cheng'].social = { spotify: 'https://open.spotify.com/x' }; }), /social "spotify"/);
  assert.match(errs((c) => { c.artists['鄭宜農 Enno Cheng'].social = { instagram: 'http://instagram.com/x' }; }), /https/);
  // The files are public: no made-up time in any of them.
  for (const f of ['event.json', 'data/tryout.json']) assert.doesNotMatch(fs.readFileSync(path.join(e.dir, f), 'utf8').replace(/https?:\S+/g, ''), CLOCK, f);
});

test('a row takes its name, English name and date from lineup.json, unless it writes its own', () => {
  const lineup = [
    { name: 'Band A', en: 'A!', page: 'https://f.example/portfolio-item/a/', added: '2026-11-19' },
    { name: 'Band B', page: 'https://f.example/portfolio-item/b/', added: '2026-12-03' },
  ];
  const [one, both, own] = tryoutRows([{ id: 'act-a', lineup: 'a' }, { id: 'act-ab', name: 'Band A ft. Band B', lineup: ['a', 'b'] }, { id: 'act-c', name: 'Band C', added: '2026-12-23' }], lineup);
  assert.deepEqual([one.name, one.en, one.added], ['Band A', 'A!', '2026-11-19']);
  assert.deepEqual([both.name, both.en, both.added], ['Band A ft. Band B', undefined, '2026-12-03']);
  assert.deepEqual([own.name, own.added], ['Band C', '2026-12-23']);
});

test('the page: the planner, with only announced facts in its text, head and Markdown copy', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-tryout-'));
  process.env.FP_BUILD = 'tryout-test';
  try {
    const e = loadEvent(SLUG);
    buildEvent(e, { out, artifactOut: `${out}-art` });
    const site = path.join(out, SLUG);
    const read = (f) => fs.readFileSync(path.join(site, f), 'utf8');
    const html = read('index.html');
    const rows = tryoutRows(e.tryout, e.lineup);
    assert.match(html, /<title>大港開唱 2027 陣容・排團工具<\/title>/);
    assert.ok(html.includes(`已公布 ${rows.length} 組陣容`), 'how many are announced');
    assert.match(html, /<link rel="canonical" href="https:\/\/chiparashi\.tw\/megaport2027\/">/);
    assert.match(html, /<meta property="og:image" content="https:\/\/chiparashi\.tw\/megaport2027\/og-image\.png">/);
    assert.match(html, /<link rel="alternate" type="text\/markdown" href="index\.md">/);
    assert.match(html, /這是非官方的排團工具。/);
    assert.match(html, /id="tabActs"/);
    assert.doesNotMatch(html, /application\/ld\+json/, 'no event dates in structured data before the timetable');
    // Every act with its intro, for readers without JavaScript; nothing about where or when it plays.
    const text = /<section class="static"[\s\S]*?<!-- \/static -->/.exec(html)[0];
    const md = read('index.md');
    const plain = text.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    for (const r of rows) { assert.ok(plain.includes(r.name), r.name); assert.ok(md.replace(/\\/g, '').includes(r.name), `${r.name} in index.md`); }
    for (const [n, a] of Object.entries(e.artists)) if (a.bio) { assert.ok(plain.includes(a.bio), `${n} intro`); }
    for (const t of [text, md]) {
      assert.doesNotMatch(t.replace(/https?:[^\s"<]+/g, ''), CLOCK);
      for (const s of e.event.tryout.stages) assert.ok(!t.includes(s.name), `${s.name} is not announced`);
      assert.doesNotMatch(t, /DAY \d/);
    }
    assert.match(fs.readFileSync(path.join(out, '_headers'), 'utf8'), /\/megaport2027\/\n {2}Link: <index\.md>/);
    // The made-up times are drawn by script into these; search engines run it, so they are told not to quote them.
    // What is announced (the acts, their intros) stays quotable.
    assert.deepEqual(noSnippet(html), TIMED);
    assert.doesNotMatch(text, /nosnippet/);
    assert.equal(read('home/index.html'), html);
    const sw = read('sw.js');
    assert.ok(!sw.includes('og-image.png') && !sw.includes('index.md'), 'neither goes into the offline cache');
    // Nor what the page shows only while being added to the Home Screen, or never: half of the first download.
    assert.ok(!sw.includes('"a2hs/') && !sw.includes('"icon-512.png"') && sw.includes('"icon-180.png"'), 'not downloaded ahead');
    assert.ok(fs.existsSync(path.join(site, 'a2hs', 'step1.webp')) && fs.existsSync(path.join(site, 'icon-512.png')), 'still on the site');
    assert.match(sw, /const PREFIX = "fp-megaport2027-";/, 'takes over from the lineup page on the phone');
    // The page's data: the links on the festival site, and each act marked 想看 on the lineup page → its set.
    const win = {};
    vm.runInNewContext(read('data.js'), { window: win });
    for (const a of e.lineup) {
      const sets = win.FP_EVENT.wants[lineupId(a.page)];
      assert.equal(sets.length, 1, `${a.name}: one set`);
      assert.ok(Object.entries(a.links).every(([k, u]) => win.FP_DATA.artists[a.name].social[k] === u), `${a.name}: links`);
    }
    assert.equal(win.FP_EVENT.tryout.stagesFrom, '2026');
    // On the board: the hours and set times of the year before, stage by stage, so planning works like the real one.
    const last = loadEvent(e.event.tryout.timesFrom);
    const slots = new Set(last.schedule.map((s) => [s.day, s.stage, s.start, s.end].join()));
    for (const s of win.FP_DATA.schedule) assert.ok(slots.has([s.day, s.stage, s.start, s.end].join()), `${s.name}: a slot of ${e.event.tryout.timesFrom}`);
    assert.deepEqual(clone(win.FP_EVENT.days).map((d) => [d.start, d.end]), last.event.days.map((d) => [d.start, d.end]));
  } finally { delete process.env.FP_BUILD; fs.rmSync(out, { recursive: true, force: true }); fs.rmSync(`${out}-art`, { recursive: true, force: true }); }
});

test('the icon files go to the edges without see-through corners (iOS fills those black), and are drawn from icon.svg', () => {
  const { event, dir } = loadEvent(SLUG);
  for (const [size, rel] of Object.entries(event.icons.png)) {
    const png = fs.readFileSync(path.join(dir, rel));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Number(size), Number(size)], rel);
    assert.equal(png[25], 2, `${rel}: colour without an alpha channel`);
  }
  assert.match(fs.readFileSync(path.join(dir, event.icons.svg), 'utf8'), /<clipPath id="corners"><rect [^>]*rx="\d+"/); // scripts/icons.mjs squares it
});

test('a real timetable may be quoted: no data-nosnippet once there is no sample layout', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-tryout-real-'));
  try {
    for (const slug of ['vagabond2026', 'megaport2026']) {
      buildEvent(loadEvent(slug), { out, artifactOut: `${out}-art` });
      const html = fs.readFileSync(path.join(out, slug, 'index.html'), 'utf8');
      assert.doesNotMatch(html, /nosnippet/, slug);
      for (const id of TIMED) assert.ok(html.includes(` id="${id}"`), `${slug}: ${id}`);
    }
  } finally { fs.rmSync(out, { recursive: true, force: true }); fs.rmSync(`${out}-art`, { recursive: true, force: true }); }
});

test('the homepage ticket still waits for dates, and counts the same acts as the page', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-tryout-site-'));
  try {
    buildSite({ out });
    const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    assert.ok(html.includes(`已公布 ${loadEvent(SLUG).tryout.length} 組陣容・每年更新`));
    const card = html.slice(html.indexOf('href="megaport2027/"'));
    assert.doesNotMatch(card.slice(0, card.indexOf('</a>')), /南霸天|t-days/);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('sets on one stage never overlap; some neighbours do, so there is a draw to try', () => {
  const { schedule } = tryoutPlanner(loadEvent(SLUG));
  let clash = 0;
  for (const a of schedule) for (const b of schedule) {
    if (a.seq >= b.seq || a.day !== b.day || !(a.start < b.end && b.start < a.end)) continue;
    assert.notEqual(a.stage, b.stage, `${a.name} and ${b.name}`);
    clash += 1;
  }
  assert.ok(clash > 10);
});

test('once the timetable is out, every sample set must still be there under its id', () => {
  const e = loadEvent('megaport2026');
  const s = e.schedule[0];
  e.codes = withCodes(e);
  e.tryout = [{ id: 'act-gone', seq: 0, name: 'Gone' }];
  assert.match(validate(e).errors.join('\n'), /tryout\.json "Gone"/);
  e.schedule = e.schedule.map((x) => (x === s ? { ...x, id: 'act-kept' } : x));
  e.tryout = [{ id: 'act-kept', seq: s.seq, name: s.name }];
  e.codes = withCodes({ ...e, codes: null });
  assert.deepEqual(validate(e).errors, [], 'an act-… id is fine in schedule.json');
});

const page = (id) => `https://f.example/portfolio-item/${id}/`;
const act = (name, id, added = '2026-12-24') => ({ name, page: page(id), links: {}, added });
const layout = { days: [{}, {}], stages: [{ id: 'A' }, { id: 'B' }] };

test('a new act goes last in the shortest column; nobody already there moves', () => {
  const rows = [
    { id: 'act-x', seq: 0, day: 1, stage: 'A', n: 1, lineup: 'x' },
    { id: 'act-y', seq: 1, day: 1, stage: 'B', n: 1, lineup: 'y' },
    { id: 'act-z', seq: 4, day: 2, stage: 'A', n: 1, lineup: 'z' },
  ];
  const before = [act('X', 'x'), act('Y', 'y'), act('Z', 'z')];
  const t = syncTryout(rows, [act('New', 'new-one'), ...before, act('洪', '洪')], layout);
  assert.deepEqual(t.rows.slice(0, 3), rows);
  assert.deepEqual(t.rows[3], { id: 'act-new-one', seq: 5, day: 2, stage: 'B', n: 1, lineup: 'new-one' });
  assert.deepEqual(t.rows[4], { id: 'act-a6', seq: 6, day: 1, stage: 'A', n: 2, lineup: '洪' });
  assert.deepEqual(t.placed, ['New', '洪']);
  assert.deepEqual(syncTryout(t.rows, [act('New', 'new-one'), ...before, act('洪', '洪')], layout).rows, t.rows, 'run again: nothing changes');
});

test('an act already there from the festival’s posts is linked, not added twice, and keeps its place and date', () => {
  const rows = [
    { id: 'act-evenfall', seq: 0, day: 1, stage: 'A', n: 1, name: '薄暮 EVENFALL', added: '2026-12-23' },
    { id: 'act-levee', seq: 1, day: 1, stage: 'B', n: 1, name: '淺堤 ft. Kim Oki', added: '2026-12-23' },
    { id: 'act-bug', seq: 2, day: 2, stage: 'A', n: 1, name: '昆蟲白 presents 甜梅號', added: '2026-12-23' },
  ];
  const t = syncTryout(rows, [act('薄暮', 'evenfall'), act('Kim Oki', 'kim-oki'), act('淺堤 Shallow Levee', 'levee'), act('甜梅號', 'sugar')], layout);
  assert.deepEqual(t.placed, []);
  assert.deepEqual(t.rows, [
    { id: 'act-evenfall', seq: 0, day: 1, stage: 'A', n: 1, added: '2026-12-23', lineup: 'evenfall' },
    { id: 'act-levee', seq: 1, day: 1, stage: 'B', n: 1, name: '淺堤 Shallow Levee ft. Kim Oki', added: '2026-12-23', lineup: ['kim-oki', 'levee'] },
    { id: 'act-bug', seq: 2, day: 2, stage: 'A', n: 1, name: '昆蟲白 presents 甜梅號', added: '2026-12-23', lineup: ['sugar'] },
  ]);
  assert.deepEqual(t.renames, [['薄暮 EVENFALL', '薄暮'], ['淺堤', '淺堤 Shallow Levee']]);
});

test('an act gone from the lineup page leaves the layout; one of several on a set only loses its link', () => {
  const rows = [
    { id: 'act-x', seq: 0, day: 1, stage: 'A', n: 1, lineup: 'x' },
    { id: 'act-yz', seq: 1, day: 1, stage: 'B', n: 1, name: 'Y ft. Z', lineup: ['y', 'z'] },
  ];
  const t = syncTryout(rows, [act('Y', 'y')], layout);
  assert.deepEqual(t.removed, ['act-x']);
  assert.deepEqual(t.rows, [{ id: 'act-yz', seq: 1, day: 1, stage: 'B', n: 1, name: 'Y ft. Z', lineup: ['y'] }]);
});

test('with last year’s slots a new act takes the first free one in the shortest column, and a full layout says so', () => {
  const act = (name) => ({ name, page: `https://f.example/portfolio-item/${name.toLowerCase()}/`, links: {} });
  const layout = { days: [{}], stages: [{ id: 'A' }, { id: 'B' }] };
  const rows = [{ id: 'act-x', seq: 0, day: 1, stage: 'A', n: 2, lineup: 'x' }, { id: 'act-y', seq: 1, day: 1, stage: 'A', n: 3, lineup: 'y' }, { id: 'act-z', seq: 2, day: 1, stage: 'B', n: 1, lineup: 'z' }];
  const slots = (day, stage) => ({ A: [1, 2, 3], B: [1] }[stage]);
  const t = syncTryout(rows, [act('X'), act('Y'), act('Z'), act('New')], layout, slots);
  assert.deepEqual(t.rows.at(-1), { id: 'act-new', seq: 3, day: 1, stage: 'A', n: 1, lineup: 'new' }, 'B is shorter but full');
  assert.throws(() => syncTryout(t.rows, [act('X'), act('Y'), act('Z'), act('New'), act('More')], layout, slots), /沒有空的時段/);
});
