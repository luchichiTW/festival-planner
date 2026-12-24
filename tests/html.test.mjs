// Taking a page apart as text (scripts/lib/html.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strip, unescapeHtml, SCRIPTS, COMMENTS } from '../scripts/lib/html.mjs';

test('strip leaves no tag behind, also when taking one out makes another', () => {
  assert.equal(strip('<p>A <b>歌</b></p>'), 'A 歌');
  assert.equal(strip('<scr<!-- -->ipt>', COMMENTS), '<script>');
  assert.equal(strip('a<!<!-- x -->-- y -->b', COMMENTS), 'ab');
  assert.equal(strip('<script>x</script >1<STYLE>y</STYLE>2', SCRIPTS), '12');
});

test('entities are read once', () => {
  assert.equal(unescapeHtml('A &amp; B&#039;s &quot;歌&quot;&nbsp;&lt;3 &unknown;'), 'A & B\'s "歌" <3 &unknown;');
  assert.equal(unescapeHtml('&amp;lt; &#38;amp;'), '&lt; &amp;');
});
