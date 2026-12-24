#!/usr/bin/env node
// Looks up an in-card player (artists.json "embeds") for each act that has none (needs the network, no account or key):
//   node scripts/find-embeds.mjs <slug> [--ids <file>] [--only <name> [--write]]
//   node scripts/find-embeds.mjs <slug> --list       → who has a player and who does not (asks no platform)
// - Apple Music (Taiwan), with Apple's Search API: the act's newest album, else its newest EP or single.
// - Spotify and YouTube have no lookup for programs that finds an act, and their terms do not allow reading their pages.
//   A person opens them and writes down what is there: --ids, a JSON file of
//   { "<name in artists.json>": { "spotify": "<artist id>", "youtube": "<video id>" } }. Here they are only looked up
//   (oEmbed): they exist, can be embedded, and the name and the song agree.
// Same names are common: Apple Music only counts when the video's song is among the act's songs there. What it finds is
// for a person to look at. --write, for one act at a time (--only), adds what was found to artists.json once someone has
// said yes. Then run scripts/check-embeds.mjs. How to use it: .claude/skills/stream-preview.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEvent, tryoutRows, splitArtists } from './validate.mjs';
import { squash, spellings } from './check-embeds.mjs';
import { itunes, oembed } from './lib/sources.mjs';

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
// A song's title without what platforms add: (Live), feat. X, - Remastered.
export const song = (t) => squash(String(t || '').replace(/[(（[【].*$/, '').replace(/\s[-–—]\s.*$/, '').replace(/\s(feat|ft)\.?\s.*$/i, ''));
const real = (s) => s.length >= (CJK.test(s) ? 2 : 4);
// A video is a song's when the song's title is in the video's.
export const inTitle = (video, songs) => { const v = squash(video); return songs.find((s) => real(song(s)) && v.includes(song(s))); };
const sameName = (a, names) => names.some((n) => squash(n) === squash(a));

async function applesOf(names) {
  const found = new Map();
  for (const n of names.slice(0, 3)) for (const r of await itunes(`search?term=${encodeURIComponent(n)}&entity=musicArtist&country=tw&limit=5`)) if (sameName(r.artistName, names)) found.set(r.artistId, r);
  const out = [];
  for (const a of [...found.values()].slice(0, 3)) {
    const r = await itunes(`lookup?id=${a.artistId}&entity=song&country=tw&limit=200`);
    out.push({ id: a.artistId, name: a.artistName, url: a.artistLinkUrl.replace(/\?.*$/, ''), songs: r.filter((x) => x.wrapperType === 'track').map((x) => x.trackName) });
  }
  return out;
}
// The newest album; not a karaoke or soundtrack version: the act's own songs, sung.
export function newestAlbum(results, artistId) {
  const own = results.filter((x) => x.wrapperType === 'collection' && x.artistId === artistId && !/instrumental|伴奏|karaoke|原聲帶|soundtrack|\bOST\b/i.test(x.collectionName))
    .sort((a, b) => b.releaseDate.localeCompare(a.releaseDate));
  const pick = own.find((x) => x.trackCount >= 7 && !/live|精選|best/i.test(x.collectionName)) || own[0];
  return pick ? { id: String(pick.collectionId), title: pick.collectionName, year: pick.releaseDate.slice(0, 4) } : null;
}

async function find(name, { ids = {}, en }) {
  const names = [...new Set([...spellings(name), ...(en ? [en] : [])])];
  const out = { name, embeds: {}, links: {}, why: [], look: [] };
  const video = ids.youtube ? await oembed('youtube', `https://www.youtube.com/watch?v=${ids.youtube}`) : null;
  if (video?.ok && video.title) { out.embeds.youtube = ids.youtube; out.why.push(`YouTube「${video.title}」（頻道 ${video.author_name}）`); }
  else out.look.push(video ? `YouTube 影片打不開、不能嵌入或還沒首播（${video.status}）` : '沒有 YouTube 影片：打開官方頻道挑一支，寫進 --ids');
  if (ids.spotify) {
    const sp = await oembed('spotify', `https://open.spotify.com/artist/${ids.spotify}`);
    if (sp.ok) {
      out.embeds.spotify = ids.spotify;
      out.links.spotify = `https://open.spotify.com/artist/${ids.spotify}`;
      (names.some((n) => squash(sp.title).includes(squash(n))) ? out.why : out.look).push(`Spotify ${out.links.spotify}：名字${names.some((n) => squash(sp.title).includes(squash(n))) ? '一樣' : '不一樣'}，打開看熱門歌曲是不是這一組的`);
    } else out.look.push(`Spotify 查不到這個 ID（${sp.status}）`);
  } else out.look.push('沒有 Spotify 藝人 ID：打開 Spotify 搜尋，寫進 --ids');
  const apples = await applesOf(names);
  const ap = apples.find((a) => video?.title && inTitle(video.title, a.songs));
  if (ap) {
    const album = newestAlbum(await itunes(`lookup?id=${ap.id}&entity=album&country=tw&limit=100`), ap.id);
    if (album) { out.embeds.appleMusic = album.id; if (/\/artist\/([^/]+\/)?\d+$/.test(ap.url)) out.links.apple = ap.url; out.why.push(`Apple Music《${album.title}》（${album.year}）：影片的歌〈${inTitle(video.title, ap.songs)}〉也在這個藝人頁`); }
  } else if (apples.length) for (const a of apples) out.look.push(`Apple Music「${a.name}」（${a.url}）：沒有影片的歌可以比對，歌有 ${a.songs.slice(0, 4).join('、')}`);
  else out.look.push('Apple Music 找不到同名藝人');
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const slug = args[0];
  if (!slug || slug.startsWith('--')) { console.error('用法：node scripts/find-embeds.mjs <活動代號> [--list] [--ids <檔案>] [--only <藝人> [--write]]'); process.exit(2); }
  if (args.includes('--write') && !opt('--only')) { console.error('--write 一次只寫一組：加 --only "<藝人>"（先給人看過再寫）'); process.exit(2); }
  const { dir, schedule, artists, lineup, tryout } = loadEvent(slug);
  const given = opt('--ids') ? JSON.parse(fs.readFileSync(opt('--ids'), 'utf8')) : {};
  const rows = schedule.length ? schedule.filter((s) => !s.note) : tryoutRows(tryout, lineup);
  const all = [...new Set(rows.flatMap((r) => artists[r.name]?.members || (artists[r.name] ? [r.name] : splitArtists(r.name))))];
  const none = all.filter((n) => !Object.keys(artists[n]?.embeds || {}).length);
  if (args.includes('--list')) { console.log(`有試聽 ${all.length - none.length} 組：${all.filter((n) => !none.includes(n)).join('、')}\n還沒有 ${none.length} 組：${none.join('、')}`); return; }
  const names = opt('--only') ? all.filter((n) => n === opt('--only')) : none;
  const act = new Map(lineup.map((a) => [a.name, a]));
  const results = [];
  for (const n of names) {
    const ids = { spotify: artists[n]?.links?.spotify?.split('/').pop(), ...given[n] };
    results.push(await find(n, { ids, en: act.get(n)?.en }).catch((e) => ({ name: n, embeds: {}, links: {}, why: [], look: [`查詢失敗：${e.message}`] })));
  }
  for (const r of results) {
    console.log(`${Object.keys(r.embeds).length ? '✓' : '✗'} ${r.name}`);
    r.why.forEach((m) => console.log(`    ${m}`));
    r.look.forEach((m) => console.log(`    ! ${m}`));
  }
  const found = results.filter((r) => Object.keys(r.embeds).length);
  console.log(`\n${results.length} 組：${found.length} 組找到播放器，${results.length - found.length} 組沒有`);
  if (args.includes('--write')) {
    for (const r of found) artists[r.name] = { bio: '', sources: [], ...artists[r.name], links: { ...r.links, ...artists[r.name]?.links }, embeds: { ...r.embeds, ...artists[r.name]?.embeds } };
    fs.writeFileSync(path.join(dir, 'data', 'artists.json'), `${JSON.stringify(artists, null, 2)}\n`);
    console.log('已寫入 artists.json，接著跑 node scripts/check-embeds.mjs');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(`✗ ${e.message}`); process.exit(1); });
