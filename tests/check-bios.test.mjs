// The checks behind an act's intro (scripts/check-bios.mjs): every year, title and Latin name has to be on the pages it
// cites, and no sentence may be taken from them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missing, copied, plain } from '../scripts/check-bios.mjs';

const PAGE = '台北樂團森林小島在 2018 年成軍，2021 年憑專輯《海邊的房間》拿下第 12 屆金音創作獎最佳搖滾專輯獎，主唱 Lulu Chen 說這張專輯花了他們整整三年才完成。';

test('years, titles and Latin names have to be on the page', () => {
  assert.deepEqual(missing('2018 年成軍的樂團，主唱是 Lulu Chen。以《海邊的房間》得獎。', PAGE), []);
  assert.deepEqual(missing('2017 年成軍，專輯是《山上的房間》，貝斯手是 Momo。', PAGE), ['2017', '山上的房間', 'Momo']);
  assert.deepEqual(missing('2018 年，《海邊的 房間》', PAGE.replace('臺', '台')), [], 'spaces do not matter');
});

test('a sentence taken from the page is flagged; names, titles and awards are not', () => {
  assert.deepEqual(copied('2018 年成軍的樂團。以《海邊的房間》得到第 12 屆金音創作獎最佳搖滾專輯獎。', PAGE), []);
  assert.deepEqual(copied('樂團。這張專輯花了他們整整三年才完成。', PAGE), ['這張專輯花了他們整整三年才完成']);
});

test('a page as text: tags, scripts and entities gone', () => {
  assert.equal(plain('<script>var a = 1</script><p>A &amp; B&#39;s <b>歌</b></p>'), "A & B's 歌");
});
