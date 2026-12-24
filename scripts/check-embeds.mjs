#!/usr/bin/env node
// Checks every in-card player of an event, and every link of its guides (steps and 其他作品), against the platforms
// themselves (needs the network; not part of npm test):
//   node scripts/check-embeds.mjs <slug> [--json <file>]
// Only the lookups the platforms offer to programs: YouTube's and Spotify's oEmbed, Apple's Search API
// (scripts/lib/sources.mjs). Their pages are not read: their terms do not allow it.
// - the song, album or video exists and can be embedded on other sites;
// - Apple Music: it belongs to the act's own artist page in "links"; YouTube: who uploaded it, against the act's channel
//   and name (another channel, e.g. the label's, is reported for a person to look at). Spotify does not say whose an
//   album is, so that is a person's to check when it is put in;
// - the title on the platform is the one written here (picks.<key>.title, or the guide's);
// - a video that has not premiered yet (only a countdown to see) is named again on the last line.
// Exit code 1 when something is wrong; warnings are listed for a person to look at.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEvent } from './validate.mjs';
import { playerOf } from './lib/guides.mjs';
import { itunes, oembed } from './lib/sources.mjs';

// Loose title match: lower case, no spaces or punctuation; either contains the other. Video titles often carry the
// song inside brackets (【神岡】, 「c r a z y」), so compare with the brackets' contents kept and with them dropped.
export const squash = (t) => String(t || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
const unbracket = (t) => String(t || '').replace(/[(（\[【「][^)）\]】」]*[)）\]】」]/g, '');
const sameTitle = (a, b) => [[squash(a), squash(b)], [squash(unbracket(a)), squash(unbracket(b))]]
  .some(([x, y]) => !!x && !!y && (x.includes(y) || y.includes(x)));
// The ways a name is written: whole, and its Chinese and Latin parts (薄暮 EVENFALL → 薄暮, EVENFALL).
export function spellings(name) {
  const latin = (name.match(/[A-Za-z][A-Za-z0-9.'’&! -]*/g) || []).map((s) => s.trim()).filter((s) => s.length > 2);
  const cjk = name.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]{2,}/g) || [];
  return [...new Set([name, ...cjk, ...latin])];
}

const appleArtist = (u) => (u || '').match(/\/(\d+)(?:\?.*)?$/)?.[1];
// "https://www.youtube.com/@SoulFa/videos" → "@soulfa": the part of a channel's address that names it.
const channelName = (u) => (/youtube\.com\/(@[^/?]+|channel\/[^/?]+|(?:user|c)\/[^/?]+)/.exec(u || '')?.[1] || '').toLowerCase();
const appleSongsCache = new Map();
function appleSongs(artistId) {
  if (!appleSongsCache.has(artistId)) {
    appleSongsCache.set(artistId, itunes(`lookup?id=${artistId}&entity=song&country=tw&limit=200`)
      .then((r) => new Set(r.filter((x) => x.wrapperType === 'track').map((x) => String(x.trackId)))));
  }
  return appleSongsCache.get(artistId);
}
// Apple takes many ids in one request.
const appleItems = new Map();
export async function loadApple(ids) {
  const want = [...new Set(ids)].filter((i) => !appleItems.has(i));
  for (let i = 0; i < want.length; i += 100) {
    const some = want.slice(i, i + 100);
    const got = await itunes(`lookup?id=${some.join(',')}&country=tw`);
    for (const id of some) appleItems.set(id, got.find((r) => String(r.trackId || r.collectionId) === id) || null);
  }
}

// title: what this repo calls it, when it does (a pick or a guide's step).
export async function check(name, entry, key, id, title = entry.picks?.[key]?.title || '') {
  const out = { name, key, id, want: title, errors: [], warnings: [], got: '', by: '' };
  const err = (m) => out.errors.push(m);
  const warn = (m) => out.warnings.push(m);
  // Too many questions in a short time is not "it is gone".
  const missing = (r, what) => (r.status === 429 || r.status === 0 ? warn(`沒查到：${r.status ? '問太快，平台暫時不回答' : '連不上'}，等一下再跑一次`) : err(what));
  if (['spotify', 'spotifyTrack', 'spotifyAlbum'].includes(key)) {
    const kind = { spotify: 'artist', spotifyTrack: 'track', spotifyAlbum: 'album' }[key];
    const o = await oembed('spotify', `https://open.spotify.com/${kind}/${id}`);
    if (!o.ok) { missing(o, `Spotify 找不到這個 ${kind}`); return out; }
    // Only whether the name is the same is said: what Spotify answers is not passed on.
    const want = kind === 'artist' ? name : title;
    if (want && !(kind === 'artist' ? spellings(want) : [want]).some((w) => sameTitle(w, o.title))) warn(`Spotify 上的名稱和「${want}」不同，打開看是不是同一個：https://open.spotify.com/${kind}/${id}`);
    return out;
  }
  if (key === 'appleMusicSong' || key === 'appleMusic') {
    const [album, song] = String(id).split('?i=');
    await loadApple([song || album]);
    const r = appleItems.get(song || album);
    if (!r) { err('Apple Music（台灣）找不到'); return out; }
    out.got = song ? r.trackName : r.collectionName;
    out.by = r.artistName;
    if (song && String(r.collectionId) !== album) err(`歌曲不在這張專輯（實際在 ${r.collectionId}）`);
    const artist = appleArtist(entry.links?.apple);
    if (artist && String(r.artistId) !== artist) {
      if (song && (await appleSongs(artist)).has(String(song))) warn(`主要演出者是 ${r.artistName}，這位藝人是合作者`);
      else if (spellings(name).some((n) => sameTitle(n, r.artistName))) warn(`在另一個同名的藝人頁（${r.artistName}），打開看是不是同一個人`);
      else err(`不是這位藝人的作品（Apple Music 演出者 ${r.artistName}）`);
    }
  } else if (key === 'youtube') {
    const o = await oembed('youtube', `https://www.youtube.com/watch?v=${id}`);
    if (!o.ok) { missing(o, o.status === 401 || o.status === 403 ? '影片不允許嵌入其他網站' : `影片打不開（${o.status}）`); return out; }
    out.got = o.title || '';
    out.by = o.author_name || '';
    // Before its premiere a video answers like any other, only without a title.
    if (!o.title) { out.waiting = true; warn('YouTube 沒有給標題：可能還沒首播，現在只看得到倒數'); return out; }
    const own = channelName(entry.links?.youtube);
    const same = (own && own === channelName(o.author_url)) || spellings(name).some((n) => squash(o.author_name).includes(squash(n)));
    if (!same) warn(`上傳的頻道是「${o.author_name}」，要看是不是本人或唱片公司的`);
  } else if (key === 'link') {
    warn('沒辦法自動檢查這個網站的連結，要自己打開看');
    return out;
  } else {
    return null; // podcasts and StreetVoice: nothing to compare against
  }
  if (title && out.got && !sameTitle(title, out.got)) warn(`平台上的名稱是「${out.got}」，這裡寫「${title}」`);
  return out;
}

// Every link of the guides (data/guides.json): { name, key, id }, `title` when the work is named (〈歌〉, 《專輯》), `more`
// for the ones under 其他作品.
export function guideLinks(guides) {
  return (guides?.lessons || []).flatMap((g) => [...g.route.map((r) => [r, {}]), ...(g.more || []).filter((m) => m.url).map((m) => [m, { more: true }])].map(([{ url, title }, more]) => {
    const apple = /^https:\/\/music\.apple\.com\/[a-z]{2}\/album\/(?:[^/]+\/)?(\d+)$/.exec(url)?.[1];
    const [key, id] = Object.entries(playerOf(url) || {})[0] || (apple ? ['appleMusic', apple] : ['link', url]);
    const work = /[〈《]([^〉》]+)/.exec(title || '')?.[1];
    return { name: g.name, key, id, ...(work && { title: work }), ...more };
  }));
}

export async function checkEmbeds(slug) {
  const { artists, lineup, guides } = loadEvent(slug);
  // The channel the festival links to, for an act still on its lineup page (data/lineup.json).
  const listed = new Map(lineup.map((a) => [a.name, a.links?.youtube]));
  const withChannel = (name, a) => (a.links?.youtube || !listed.get(name) ? a : { ...a, links: { ...a.links, youtube: listed.get(name) } });
  const jobs = Object.entries(artists).flatMap(([name, a]) => Object.entries(a.embeds || {}).map(([k, id]) => () => check(name, withChannel(name, a), k, id)));
  // The guides, against the same act's accounts.
  for (const { name, key, id, title } of guideLinks(guides)) jobs.push(() => check(name, withChannel(name, artists[name] || {}), key, id, title));
  // Everything on Apple Music in one request, before the rest.
  await loadApple([...Object.values(artists).flatMap((a) => [a.embeds?.appleMusic, a.embeds?.appleMusicSong]), ...guideLinks(guides).filter((l) => l.key === 'appleMusic').map((l) => l.id)].filter(Boolean).map((i) => String(i).split('?i=').pop()));
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: 2 }, async () => {
    while (next < jobs.length) { const r = await jobs[next++](); if (r) results.push(r); }
  }));
  return results.sort((x, y) => x.name.localeCompare(y.name) || x.key.localeCompare(y.key));
}

export function summary(results) {
  const bad = results.filter((r) => r.errors.length).length;
  const waiting = results.filter((r) => r.waiting);
  return `${results.length} 個連結：${results.length - bad - waiting.length} 個可用，${bad} 個有錯，${results.filter((r) => r.warnings.length).length} 個要人看`
    + (waiting.length ? `\n${waiting.length} 個還沒首播：${waiting.map((r) => `${r.name} https://www.youtube.com/watch?v=${r.id}`).join('、')}` : '');
}

async function main() {
  const args = process.argv.slice(2);
  const slug = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--json');
  if (!slug) { console.error('用法：node scripts/check-embeds.mjs <活動代號> [--json <檔案>]'); process.exit(2); }
  const results = await checkEmbeds(slug);
  for (const r of results) {
    const mark = r.errors.length ? '✗' : r.warnings.length ? '!' : '✓';
    console.log(`${mark} ${r.name} · ${r.key} · ${r.got || r.id}${r.by ? `（${r.by}）` : ''}`);
    r.errors.forEach((m) => console.log(`    ✗ ${m}`));
    r.warnings.forEach((m) => console.log(`    ! ${m}`));
  }
  const bad = results.filter((r) => r.errors.length).length;
  console.log(`\n${summary(results)}`);
  const j = args.indexOf('--json');
  if (j >= 0 && args[j + 1]) fs.writeFileSync(args[j + 1], JSON.stringify(results, null, 2));
  process.exit(bad ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
