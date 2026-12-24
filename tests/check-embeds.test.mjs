// The player check (scripts/check-embeds.mjs), without the network: which links of a guide it looks at, and a video that
// has not premiered yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, guideLinks, summary } from '../scripts/check-embeds.mjs';

const yt = (id) => `https://www.youtube.com/watch?v=${id}`;

test('a guide: its steps and 其他作品 are looked at, a link nothing here can check is said, one without a link is not', () => {
  const lessons = [{ name: 'A', route: [{ url: yt('aaaaaaaaaaa') }], more: [
    { title: 'x', url: yt('bbbbbbbbbbb') }, { title: 'y', url: 'https://music.apple.com/tw/album/1834634854' }, { title: 'z', url: 'https://example.com/z' }, { title: 'no link' },
  ] }];
  assert.deepEqual(guideLinks({ lessons }), [
    { name: 'A', key: 'youtube', id: 'aaaaaaaaaaa' },
    { name: 'A', key: 'youtube', id: 'bbbbbbbbbbb', more: true },
    { name: 'A', key: 'appleMusic', id: '1834634854', more: true },
    { name: 'A', key: 'link', id: 'https://example.com/z', more: true },
  ]);
  assert.deepEqual(guideLinks({ lessons: [{ name: 'B', route: [] }] }), []);
  assert.deepEqual(guideLinks(null), []);
});

test('a video that has not premiered: YouTube answers without a title, and the check says so', async () => {
  const real = globalThis.fetch;
  const answer = (meta) => { globalThis.fetch = async (url) => (String(url).includes('/oembed') ? Response.json(meta) : new Response('')); };
  try {
    answer({ type: 'video', html: '<iframe></iframe>' });
    const waiting = await check('A', {}, 'youtube', 'xmgApvFRCEs');
    assert.deepEqual(waiting.errors, []);
    assert.match(waiting.warnings.join(), /還沒首播/);
    assert.equal(waiting.waiting, true);
    answer({ title: 'A - Song', author_name: 'A' });
    const out = await check('A', {}, 'youtube', 'eIjdd87FwTc');
    assert.doesNotMatch(out.warnings.join(), /還沒首播/);
    assert.match(summary([waiting, out]), /2 個連結：1 個可用，0 個有錯.*1 個還沒首播：A https:\/\/www\.youtube\.com\/watch\?v=xmgApvFRCEs/s);
    assert.doesNotMatch(summary([out]), /還沒首播/);
  } finally { globalThis.fetch = real; }
});

test('a link nothing here can check is left for a person', async () => {
  const r = await check('A', {}, 'link', 'https://example.com/z');
  assert.match(r.warnings.join(), /沒辦法自動檢查/);
});
