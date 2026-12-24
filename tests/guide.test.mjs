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
import { checkWords } from '../scripts/lib/languages.mjs';
import { keepGuides } from './helpers.mjs';

const clone = (o) => JSON.parse(JSON.stringify(o));
const one = () => { const e = clone(loadEvent('megaport2027')); keepGuides(e, (g) => g === e.guides.lessons[0]); e.guidesIn = {}; return e; }; // the Chinese alone
const NAMES = new Set(['Tempalay', '洪榮宏', '公館青少年', '呂允', '公館青少年 ft. 呂允']);

test('a guide is checked: act, steps that play in the page, sources, no 吹音樂, no 「入坑」', () => {
  assert.deepEqual(validate(one()).errors, []);
  const cases = [
    ['unknown act', (g) => { g.name = 'Nobody'; }, /陣容裡沒有這個名字/],
    ['id as a file name', (g) => { g.id = 'Tempalay!'; }, /id 要是小寫英文/],
    ['a step that is not a video or an album', (g) => { g.route[0].url = 'https://example.com/a'; }, /第 1 步的 url/],
    ['kind', (g) => { g.route[1].kind = 'Live'; }, /第 2 步的 kind "Live"/],
    ['no steps at all', (g) => { delete g.route; }, /缺少 route/],
    ['no steps, but a first song', (g) => { g.route = []; g.first = { title: 'x' }; }, /route 是空的，first 也要是 null/],
    ['StreetVoice as a source', (g) => { g.srcs.x = { name: '吹音樂', url: 'https://blow.streetvoice.com/1/' }; }, /來源 x（blow\.streetvoice\.com）不能用：/],
    ['a site that keeps assistants out', (g) => { g.srcs.x = { name: 'Yahoo', url: 'https://news.yahoo.co.jp/articles/1' }; }, /來源 x（news\.yahoo\.co\.jp）不能用：/],
    ['a video as a source', (g) => { g.srcs.x = { name: '影片說明', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa' }; }, /來源 x（youtube\.com）不能用：/],
    ['a link to such a site', (g) => { g.more = [{ title: 'x', url: 'https://streetvoice.com/a/songs/1/' }]; }, /不放這個網站的連結/],
    ['the word', (g) => { g.why[0].t = '很多人的入坑曲'; }, /why\.0\.t 有「入坑」/],
    ['the other word', (g) => { g.oneLine = '好入口的三人組'; }, /oneLine 有「好入口」/],
    ['telling people what to listen for', (g) => { g.route[0].listen = '聽聽看鼓的節奏'; }, /route\.0\.listen 有「聽聽看」/],
    ['a ranking', (g) => { g.summary[1] = '專輯拿到第 8 名'; }, /summary\.1 寫了排名/],
    ['a chart', (g) => { g.music.chart = [['A', '2020', 1]]; }, /不放名次圖表/],
    ['a source nobody listed', (g) => { g.love[0].src = 'nope'; }, /來源 "nope" 不在 srcs 裡/],
    ['made by fans, and not said', (g) => { g.srcs.x = { name: 'Kpop Profiles', url: 'https://kprofiles.com/a/' }; }, /樂迷整理的來源，要寫 unsure/],
    ['unsure without a reason', (g) => { g.unsure = ' '; }, /unsure 要寫出哪裡不確定/],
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
  // An act without official videos of its own: only the introduction (陰式搖滾 Radiohand, 黑狼).
  const none = one();
  Object.assign(none.guides.lessons[0], { route: [], first: null, more: [] });
  assert.deepEqual(validate(none).errors, []);
  assert.deepEqual((({ files, index }) => [files[0].steps, index.list[0].steps])(guideFiles({ guides: none.guides, names: NAMES })), [[], 0]);
  const unsure = one();
  unsure.guides.lessons[0].unsure = '成員來自樂迷整理的網站。';
  unsure.guides.lessons[0].srcs.x = { name: 'Kpop Profiles', url: 'https://kprofiles.com/a/' };
  assert.deepEqual(validate(unsure).errors, []);
  assert.deepEqual((({ files, index }) => [files[0].unsure, index.list[0].unsure])(guideFiles({ guides: unsure.guides, names: NAMES })), ['成員來自樂迷整理的網站。', true]);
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
  const other = clone(g);
  Object.assign(other.route[0], { title: 'EP《GO MODE》（2022）', kind: 'EP' });
  Object.assign(other.route[1], { title: '〈Inception〉（2024）', kind: '影片' }); // official, neither an MV nor only a cover
  assert.deepEqual(guideFiles({ guides: { lessons: [other] }, names: NAMES }).files[0].steps.slice(0, 2).map((s) => [s.title, s.kind, s.year]), [['《GO MODE》', 'EP', '2022'], ['〈Inception〉', '官方影片', '2024']]);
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
    assert.ok(![...win.FP_GUIDES.next].some((n) => lessons.some((g) => g.name === n)) && [...win.FP_GUIDES.next].every((n) => queue.includes(n)));
    assert.equal(win.FP_GUIDES.next.length, Math.min(5, queue.filter((n) => !lessons.some((g) => g.name === n)).length));
    for (const g of lessons) {
      assert.ok(read('megaport2027', 'sw.js').includes(`"guides/${g.id}.json"`), g.id);
      assert.equal(JSON.parse(read('megaport2027', `guides/${g.id}.json`)).steps.length, g.route.length);
    }
    const { guidesIn } = loadEvent('megaport2027');
    assert.ok(Object.keys(guidesIn.en).length > 0 && Object.keys(guidesIn.ja).length > 0);
    for (const lang of ['en', 'ja']) for (const g of lessons) assert.equal(read('megaport2027', 'sw.js').includes(`"guides/${g.id}.${lang}.json"`), g.id in guidesIn[lang], `${g.id} in ${lang}, offline too`);
    assert.match(read('megaport2027', 'index.html'), /<select id="langBtn"[\s\S]*日本語/);
    assert.doesNotMatch(read('megaport2026', 'index.html') + read('megaport2026', 'sw.js'), /i18n\.ja|日本語/, 'Japanese only where the event offers it');
    const html = read('megaport2027', 'index.html');
    assert.ok(html.indexOf('src="guide.js"') > 0 && html.indexOf('src="guide.js"') < html.indexOf('src="app.js"'), 'before app.js');
    assert.match(read('megaport2027', 'styles.css'), /\.gd-step/);
    assert.doesNotMatch(read('megaport2026', 'index.html') + read('megaport2026', 'sw.js') + read('megaport2026', 'data.js') + read('megaport2026', 'styles.css'), /guide\.js|FP_GUIDES|\.gd-/);
    assert.doesNotMatch(fs.readFileSync(path.join(`${out}-art`, 'megaport2027', 'index.html'), 'utf8'), /FP_GUIDES = /, 'website only');
  } finally { fs.rmSync(out, { recursive: true, force: true }); fs.rmSync(`${out}-art`, { recursive: true, force: true }); }
});

/* ---------- in English (data/guides.en.json) ---------- */
const EN = {
  oneLine: 'Psychedelic pop trio from Tokyo',
  summary: ['Formed in Tokyo in 2014.', 'Played Nippon Budokan in 2024.', 'Shared a bill with Amazing Show in Taipei in 2018.'],
};
function inEnglish() {
  const e = one();
  const g = e.guides.lessons[0];
  // Every number in the Chinese has to be in the English, so the made-up lines repeat the years.
  const years = (s) => [...new Set(s.match(/(?:19|20)\d{2}/g) || [])].join(' ');
  const say = (s, what) => `${what} ${years(s)}`.trim();
  g.summary = ['2014 年在東京成軍。', '2024 年在日本武道館演出。', '2018 年在台北和美秀集團同台。'];
  e.guidesIn = { en: { [g.id]: {
    ...EN,
    route: g.route.map((r) => ({ step: say(r.step, 'Song'), title: '“Song” (歌)', by: 'Tempalay', listen: say(r.listen, 'Released in') })),
    more: g.more.map((m) => ({ title: '“Another”', note: say(m.note, 'Played live') })),
    love: g.love.map((x) => ({ h: 'Arrangement', t: say(x.t, 'The review says it is hard to predict.'), who: say(x.who, 'Real Sound') })),
    taiwan: g.taiwan.map((x) => ({ t: say(x.t, 'At The Wall, Taipei.') })),
    music: { genres: g.music.genres.map(() => 'Indie rock'), text: say(g.music.text, 'A gospel choir joined in') },
    members: g.facts.members.map(([n, r]) => ['Ryoto Ohara (小原綾斗)', say(r, 'Vocals')]),
  } } };
  return e;
}

test('a guide in English: the same parts as the Chinese one, the same years, and the same rules', () => {
  assert.deepEqual(validate(inEnglish()).errors, []);
  const cases = [
    ['a guide nobody wrote', (en) => { en.nobody = {}; }, /guides\.en\.json "nobody": guides\.json 沒有這一份/],
    ['a step missing', (en) => { en.tempalay.route.pop(); }, /route 要有 \d+ 個，和中文一樣多/],
    ['a part missing', (en) => { delete en.tempalay.music; }, /缺少 music\.text/],
    ['another year', (en) => { en.tempalay.summary[0] = 'Formed in Tokyo in 2015.'; }, /summary\.0 的年份和中文不一樣/],
    ['Chinese left in', (en) => { en.tempalay.summary[0] = '東京 2014'; }, /summary\.0 還有中日文/],
    ['talking to the visitor', (en) => { en.tempalay.route[0].listen += ' Listen for the drums.'; }, /route\.0\.listen 有「Listen for」/],
    ['a line too long for its row', (en) => { en.tempalay.oneLine = 'A trio '.repeat(20); }, /oneLine 最多 90 個字元/],
    ['a ranking', (en) => { en.tempalay.oneLine = 'A chart-topping trio'; }, /oneLine 寫了排名/],
    ['a doubt left out', (en, g) => { g.unsure = '成員未確認。'; }, /缺少 unsure/],
  ];
  for (const [name, breakIt, expected] of cases) {
    const e = inEnglish();
    breakIt(e.guidesIn.en, e.guides.lessons[0]);
    const { errors } = validate(e);
    assert.ok(errors.some((x) => expected.test(x)), `${name}: ${JSON.stringify(errors)}`);
  }
});

test('its file: English words, and the same players, links and shows', () => {
  const { guides, guidesIn: words } = inEnglish();
  const { files, translated, index } = guideFiles({ guides, words, names: NAMES, day1: '2027-03-20' });
  const english = translated.en;
  assert.deepEqual(index.list[0].en, { name: 'Tempalay', oneLine: EN.oneLine });
  const [f, en] = [files[0], english[0]];
  assert.equal(en.id, f.id);
  assert.deepEqual(en.steps.map((s) => [s.url, s.play, s.year]), f.steps.map((s) => [s.url, s.play, s.year]));
  assert.deepEqual([en.steps[0].title, en.steps[0].kind, en.steps[4].kind], ['“Song” (歌)', 'Official music video', 'Album']);
  assert.deepEqual(en.shows.map((s) => [s.d, s.src]), f.shows.map((s) => [s.d, s.src]));
  assert.deepEqual([en.love[0].src, en.sources], [f.love[0].src, f.sources]);
  // Titles that say the same in every language need no English of their own.
  delete words.en.tempalay.route[2].title;
  assert.equal(guideFiles({ guides, words, names: NAMES }).translated.en[0].steps[2].title, '“預言者”');
  assert.deepEqual(guideFiles({ guides, names: NAMES }).translated, {}, 'none without a translation');
  assert.equal(guideFiles({ guides, names: NAMES }).index.list[0].en, undefined);
});

test('a guide is called in English and Japanese what the rest of the page calls the act', () => {
  const { guides, guidesIn, lineup, tryout } = loadEvent('megaport2027');
  const names = new Set([...lineup, ...tryout].map((a) => a.name).filter(Boolean));
  for (const g of guides.lessons) {
    const name = guideName(g.name, names);
    const en = [...tryout, ...lineup].find((a) => a.name === name)?.en;
    for (const lang of ['en', 'ja']) if (guidesIn[lang][g.id]) assert.equal(guidesIn[lang][g.id].name || name, en || name, `${g.name} ${lang}`);
  }
});

/* ---------- in Japanese (data/guides.ja.json, artists.json "bioJa") ---------- */
test('Japanese: names and titles stay as they are written; Chinese left in, leading words and rankings are caught', () => {
  const said = (text, zh = '') => { const errors = []; checkWords('ja', 'summary.0', text, zh, (x) => errors.push(x)); return errors.join('\n'); };
  for (const ok of [
    ['2014年に東京で結成された3人組バンド。', '2014 年在東京成軍的三人樂團。'],
    ['Enno Cheng（鄭宜農）は『兄弟沒夢不應該』と「天已經要光」を出した。'],
    ['石角友香、Real Sound（2024）', '石角友香，Real Sound（2024）'],
    ['暴力からの生還、会場、個人、過去、現在、誰か'],
  ]) assert.equal(said(...ok), '', ok[0]);
  for (const [text, zh, expected] of [
    ['', '', /缺少 summary\.0/],
    ['2015年に結成。', '2014 年成軍。', /年份和中文不一樣（中文 2014，日文 2015）/],
    ['台北の搖滾樂團。', '', /還有中文字「樂」/],
    ['後龐克獨立搖滾民謠龐克金屬硬核', '', /還有(中文字|沒有假名)/],
    ['ドラムに注目。', '', /有「注目」/],
    ['ぜひライブへ。', '', /有「ぜひ」/],
    ['アルバムは1位になった。', '', /寫了排名/],
  ]) assert.match(said(text, zh), expected, text);
});

test('a guide in Japanese: titles in Japanese quotes, kinds in Japanese', () => {
  const { guides, guidesIn: { en } } = inEnglish();
  const words = { ja: clone(en) };
  for (const r of words.ja.tempalay.route) delete r.title;
  const { translated, index } = guideFiles({ guides, words, names: NAMES });
  const { steps } = translated.ja[0];
  assert.deepEqual([steps[2].title, steps[2].kind, steps[4].title, steps[4].kind], ['「預言者」', '公式MV', '『((ika))』', 'アルバム']);
  assert.deepEqual(Object.keys(index.list[0]).filter((k) => ['en', 'ja'].includes(k)), ['ja']);
});
