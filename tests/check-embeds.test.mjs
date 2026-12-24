// The player check (scripts/check-embeds.mjs), without the network: which links of a guide it looks at, and a video that
// has not premiered yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, guideLinks, summary } from '../scripts/check-embeds.mjs';

const yt = (id) => `https://www.youtube.com/watch?v=${id}`;

test('a guide: its steps and 其他作品 are looked at, a link nothing here can check is said, one without a link is not', () => {
  const lessons = [{ name: 'A', route: [{ url: yt('aaaaaaaaaaa') }], more: [
    { title: '〈x〉MV', url: yt('bbbbbbbbbbb') }, { title: 'y', url: 'https://music.apple.com/tw/album/1834634854' }, { title: 'z', url: 'https://example.com/z' }, { title: 'no link' },
  ] }];
  assert.deepEqual(guideLinks({ lessons }), [
    { name: 'A', key: 'youtube', id: 'aaaaaaaaaaa' },
    { name: 'A', key: 'youtube', id: 'bbbbbbbbbbb', title: 'x', more: true },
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

test('only the lookups the platforms offer to programs are asked: no page of YouTube or Spotify is read', async () => {
  const real = globalThis.fetch;
  const asked = [];
  const answers = (by) => { globalThis.fetch = async (url) => { asked.push(String(url)); return Response.json(by(String(url))); }; };
  try {
    answers(() => ({ title: '別的歌', author_name: 'Label', author_url: 'https://www.youtube.com/@label' }));
    const other = await check('甜約翰 Sweet John', { links: { youtube: 'https://www.youtube.com/@sweetjohn' } }, 'youtube', 'aaaaaaaaaaa', '失蹤人口');
    assert.match(other.warnings.join(), /上傳的頻道是「Label」/);
    assert.match(other.warnings.join(), /平台上的名稱是「別的歌」，這裡寫「失蹤人口」/);
    answers(() => ({ title: '失蹤人口 Missing You', author_name: 'SJ', author_url: 'https://www.youtube.com/@SweetJohn' }));
    assert.deepEqual((await check('甜約翰 Sweet John', { links: { youtube: 'https://www.youtube.com/@sweetjohn/videos' } }, 'youtube', 'aaaaaaaaaaa', '失蹤人口')).warnings, [], 'the act’s own channel, by its address');
    answers(() => ({ title: 'Dear' }));
    const same = await check('甜約翰', {}, 'spotifyAlbum', '78LD1WVrh7ssEv0n1AVXGF', 'Dear');
    assert.deepEqual([same.errors, same.warnings, same.got], [[], [], ''], 'what Spotify answers is compared, not passed on');
    assert.match((await check('甜約翰', {}, 'spotifyAlbum', '78LD1WVrh7ssEv0n1AVXGF', 'In Mind')).warnings.join(), /名稱和「In Mind」不同/);
    assert.ok(asked.length && asked.every((u) => /^https:\/\/(www\.youtube|open\.spotify)\.com\/oembed\?/.test(u)), asked.join(' '));
  } finally { globalThis.fetch = real; }
});
