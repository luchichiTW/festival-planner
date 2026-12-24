// 認識演出者 (events/<slug>/data/guides.json): what validate stops, what each guide's file holds, and which events get it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { loadEvent, validate } from '../scripts/validate.mjs';
import { build } from '../scripts/build.mjs';
import { guideFiles, guideName, playerOf } from '../scripts/lib/guides.mjs';

const clone = (o) => JSON.parse(JSON.stringify(o));
const one = () => { const e = clone(loadEvent('megaport2027')); e.guides.lessons = [e.guides.lessons[0]]; return e; };
const NAMES = new Set(['Tempalay', '洪榮宏', '公館青少年', '呂允', '公館青少年 ft. 呂允']);

test('a guide is checked: act, steps that play in the page, sources, no 吹音樂, no 「入坑」', () => {
  assert.deepEqual(validate(one()).errors, []);
  const cases = [
    ['unknown act', (g) => { g.name = 'Nobody'; }, /陣容裡沒有這個名字/],
    ['id as a file name', (g) => { g.id = 'Tempalay!'; }, /id 要是小寫英文/],
    ['a step that is not a video or an album', (g) => { g.route[0].url = 'https://example.com/a'; }, /第 1 步的 url/],
    ['kind', (g) => { g.route[1].kind = 'Live'; }, /第 2 步的 kind "Live"/],
    ['no steps', (g) => { g.route = []; }, /缺少 route/],
    ['StreetVoice as a source', (g) => { g.srcs.x = { name: '吹音樂', url: 'https://blow.streetvoice.com/1/' }; }, /不引用吹音樂/],
    ['the word', (g) => { g.why[0].t = '很多人的入坑曲'; }, /why\.0\.t 有「入坑」/],
    ['the other word', (g) => { g.oneLine = '好入口的三人組'; }, /oneLine 有「好入口」/],
    ['telling people what to listen for', (g) => { g.route[0].listen = '聽聽看鼓的節奏'; }, /route\.0\.listen 有「聽聽看」/],
    ['a ranking', (g) => { g.summary[1] = '專輯拿到第 8 名'; }, /summary\.1 寫了排名/],
    ['a chart', (g) => { g.music.chart = [['A', '2020', 1]]; }, /不放名次圖表/],
    ['a source nobody listed', (g) => { g.love[0].src = 'nope'; }, /來源 "nope" 不在 srcs 裡/],
    ['no sources', (g) => { g.srcs = {}; }, /沒有資料來源/],
  ];
  for (const [name, breakIt, expected] of cases) {
    const e = one();
    breakIt(e.guides.lessons[0]);
    const { errors } = validate(e);
    assert.ok(errors.some((x) => expected.test(x)), `${name}: ${JSON.stringify(errors)}`);
  }
  const said = (listen) => { const e = one(); e.guides.lessons[0].route[0].listen = listen; return validate(e).errors; };
  assert.deepEqual(said('迷你專輯，收錄〈若是我回頭來牽你的手〉和《注意》。'), [], 'a mini album and the names of works are not talking to anyone');
  assert.match(said('〈歌〉是給你的。').join(), /有「你」/);
  const twice = one();
  twice.guides.lessons.push(twice.guides.lessons[0]);
  assert.ok(validate(twice).errors.some((x) => /重複/.test(x)));
});

test('names and links as the guides write them', () => {
  assert.equal(guideName('洪榮宏 Chris Hung', NAMES), '洪榮宏');
  assert.equal(guideName('公館青少年 ft. 呂允', NAMES), '公館青少年 ft. 呂允');
  assert.equal(guideName('Tempalays', NAMES), '');
  assert.deepEqual(playerOf('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3'), { youtube: 'dQw4w9WgXcQ' });
  assert.deepEqual(playerOf('https://youtu.be/dQw4w9WgXcQ'), { youtube: 'dQw4w9WgXcQ' });
  assert.deepEqual(playerOf('https://open.spotify.com/album/46yFYGF7mbFCnwQbMgetRp?si=x'), { spotifyAlbum: '46yFYGF7mbFCnwQbMgetRp' });
  assert.equal(playerOf('http://www.youtube.com/watch?v=dQw4w9WgXcQ'), null);
});

test('a guide’s file: only what is shown, shows in Taiwan only when there are any, never the festival itself', () => {
  const { guides } = one();
  const g = guides.lessons[0];
  const make = () => guideFiles({ guides, names: NAMES, day1: '2027-03-20' }).files[0];
  const f = make();
  assert.deepEqual(f.steps[0], { step: '2018 年作品', title: '〈どうしよう〉', kind: '官方 MV', year: '2018', by: 'SPACE SHOWER', url: g.route[0].url, play: { youtube: 'TRpAf1aqw3g' }, listen: g.route[0].listen });
  assert.deepEqual([f.steps[3].title, f.steps[3].kind, f.steps[3].year], ['〈とん〉@ 日本武道館', '現場影像', '2024']);
  const audio = clone(g);
  Object.assign(audio.route[0], { title: '〈一支小雨傘〉官方音訊（1982）', kind: '音訊' }); // a record company's upload with only the cover
  assert.deepEqual((({ title, kind, year }) => [title, kind, year])(guideFiles({ guides: { lessons: [audio] }, names: NAMES }).files[0].steps[0]), ['〈一支小雨傘〉', '官方音訊', '1982']);
  assert.deepEqual([f.steps[4].title, f.steps[4].play], ['《((ika))》', { spotifyAlbum: '46yFYGF7mbFCnwQbMgetRp' }]);
  assert.deepEqual(f.shows.map((s) => s.d), ['2018/12/16', '2019/5/22']);
  assert.doesNotMatch(JSON.stringify(f), /目前查不到|かっこいいけれど/, 'no notes on what was not found, no quotes in Japanese');
  g.taiwan = [{ d: '2015', t: '…', src: 'now' }];
  assert.deepEqual(make().shows.map((s) => s.d), ['2015'], 'a year alone is a date');
  g.taiwan = [{ d: '日期未查到', t: '…', src: 'now' }, { d: '2027/3/20–21', t: '大港開唱', src: 'now' }];
  assert.deepEqual(make().shows, []);
  delete g.taiwan; delete g.love; delete g.music; delete g.facts; delete g.more;
  assert.deepEqual([make().shows, make().love, make().genres, make().members, make().more], [[], [], [], [], []]);
});

test('the site: one file per guide in the offline copy, the newest first in the page; other events have none of it', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-guide-'));
  try {
    build('megaport2027', { out, artifactOut: `${out}-art` });
    build('megaport2026', { out, artifactOut: `${out}-art` });
    const read = (slug, f) => fs.readFileSync(path.join(out, slug, f), 'utf8');
    const { lessons, queue } = loadEvent('megaport2027').guides;
    const win = {};
    vm.runInNewContext(read('megaport2027', 'data.js'), { window: win });
    assert.deepEqual([...win.FP_GUIDES.list].map((g) => g.id), lessons.map((g) => g.id).reverse());
    assert.ok(![...win.FP_GUIDES.next].some((n) => lessons.some((g) => g.name === n)) && queue.includes(win.FP_GUIDES.next[0]));
    for (const g of lessons) {
      assert.ok(read('megaport2027', 'sw.js').includes(`"guides/${g.id}.json"`), g.id);
      assert.equal(JSON.parse(read('megaport2027', `guides/${g.id}.json`)).steps.length, g.route.length);
    }
    const html = read('megaport2027', 'index.html');
    assert.ok(html.indexOf('src="guide.js"') > 0 && html.indexOf('src="guide.js"') < html.indexOf('src="app.js"'), 'before app.js');
    assert.match(read('megaport2027', 'styles.css'), /\.gd-step/);
    assert.doesNotMatch(read('megaport2026', 'index.html') + read('megaport2026', 'sw.js') + read('megaport2026', 'data.js') + read('megaport2026', 'styles.css'), /guide\.js|FP_GUIDES|\.gd-/);
    assert.doesNotMatch(fs.readFileSync(path.join(`${out}-art`, 'megaport2027', 'index.html'), 'utf8'), /FP_GUIDES = /, 'website only');
  } finally { fs.rmSync(out, { recursive: true, force: true }); fs.rmSync(`${out}-art`, { recursive: true, force: true }); }
});
