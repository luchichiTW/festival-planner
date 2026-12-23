#!/usr/bin/env node
// Finds an in-card player (artists.json "embeds") for each act that has none, on the platforms themselves (needs the
// network, no account or key):
//   node scripts/find-embeds.mjs <slug> [--spotify <file>] [--only <name> [--write]]
//   node scripts/find-embeds.mjs <slug> --list       → who has a player and who does not (asks no platform)
// - YouTube: the channel the festival links to, else a channel with the act's name; its most-watched music video.
// - Apple Music (Taiwan): the act's newest album, else its newest EP or single.
// - Spotify: the whole artist. Spotify has no open search, so its artist ids come from a person: a JSON file of
//   { "<name in artists.json>": "<artist id>" }, or "links.spotify" already in artists.json.
// Same names are common, so a platform only counts when the songs agree: its titles are compared with the other
// platforms' for the same act. What it finds is for a person to look at. --write, for one act at a time (--only), adds that
// act's confirmed players and artist pages to artists.json once someone has said yes. Then run scripts/check-embeds.mjs. How to use it: .claude/skills/stream-preview.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEvent, tryoutRows, splitArtists } from './validate.mjs';
import { get, text, json, squash, channelOf } from './check-embeds.mjs';

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
// A song's title without what platforms add: (Live), feat. X, - Remastered.
export const song = (t) => squash(String(t || '').replace(/[(（[【].*$/, '').replace(/\s[-–—]\s.*$/, '').replace(/\s(feat|ft)\.?\s.*$/i, ''));
const real = (s) => s.length >= (CJK.test(s) ? 2 : 4);
// How many of one platform's songs are among the other's.
export const shared = (a, b) => { const set = new Set(b.map(song)); return new Set(a.map(song).filter((s) => real(s) && set.has(s))).size; };
// A video is a song's when the song's title is in the video's.
export const inTitle = (video, songs) => { const v = squash(video); return songs.find((s) => real(song(s)) && v.includes(song(s))); };
// The ways a name is written: whole, and its Chinese and Latin parts (薄暮 EVENFALL → 薄暮, EVENFALL).
export function spellings(name) {
  const latin = (name.match(/[A-Za-z][A-Za-z0-9.'’&! -]*/g) || []).map((s) => s.trim()).filter((s) => s.length > 2);
  const cjk = name.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]{2,}/g) || [];
  return [...new Set([name, ...cjk, ...latin])];
}
const sameName = (a, names) => names.some((n) => squash(n) === squash(a));

// "1.2M", "757K", "1,234 views" → a number.
export const views = (s) => { const m = /([\d.,]+)\s*([KMB]?)/.exec(s || ''); return m ? parseFloat(m[1].replace(/,/g, '')) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1) : 0; };
export function videosIn(html) {
  const out = new Map();
  for (const m of html.matchAll(/"lockupMetadataViewModel":\{"title":\{"content":("(?:[^"\\]|\\.)*")/g)) {
    const after = html.slice(m.index, m.index + 6000);
    const before = html.slice(Math.max(0, m.index - 12000), m.index);
    const id = [...before.matchAll(/\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\//g)].at(-1)?.[1];
    if (id && !out.has(id)) out.set(id, { id, title: JSON.parse(m[1]), views: views(/"content":"([\d.,]+[KMB]?)(?: views)?"/.exec(after.slice(m[0].length))?.[1]) });
  }
  return [...out.values()];
}
const MV = /music\s*video|\bM\/?V\b|官方\s*MV|ミュージック/i;
export function bestVideo(videos, songs) {
  const ok = videos.filter((v) => inTitle(v.title, songs) && !/teaser|trailer|預告|幕後|making|shorts/i.test(v.title)).sort((a, b) => b.views - a.views);
  return ok.find((v) => MV.test(v.title)) || ok[0] || null;
}

async function spotifyOf(id) {
  const m = /id="__NEXT_DATA__" type="application\/json">(.*?)<\/script>/s.exec(await text(`https://open.spotify.com/embed/artist/${id}`));
  const e = m && JSON.parse(m[1])?.props?.pageProps?.state?.data?.entity;
  return e ? { id, name: e.name, songs: (e.trackList || []).map((t) => t.title) } : null;
}
// iTunes answers about 20 requests a minute; ask one at a time.
let queue = Promise.resolve();
const itunes = (q) => { const p = queue.then(async () => { await new Promise((r) => setTimeout(r, 700)); return json(`https://itunes.apple.com/${q}`); }); queue = p.catch(() => {}); return p; };
async function applesOf(names) {
  const found = new Map();
  for (const n of names.slice(0, 3)) for (const r of (await itunes(`search?term=${encodeURIComponent(n)}&entity=musicArtist&country=tw&limit=5`))?.results || []) if (sameName(r.artistName, names)) found.set(r.artistId, r);
  const out = [];
  for (const a of [...found.values()].slice(0, 3)) {
    const r = (await itunes(`lookup?id=${a.artistId}&entity=song&country=tw&limit=200`))?.results || [];
    out.push({ id: a.artistId, name: a.artistName, url: a.artistLinkUrl.replace(/\?.*$/, ''), songs: r.filter((x) => x.wrapperType === 'track').map((x) => x.trackName) });
  }
  return out;
}
async function albumOf(artistId) {
  const r = ((await itunes(`lookup?id=${artistId}&entity=album&country=tw&limit=100`))?.results || [])
    .filter((x) => x.wrapperType === 'collection' && x.artistId === artistId).sort((a, b) => b.releaseDate.localeCompare(a.releaseDate));
  // Not a karaoke or soundtrack version: the act's own songs, sung.
  const own = r.filter((x) => !/instrumental|伴奏|karaoke|原聲帶|soundtrack|\bOST\b/i.test(x.collectionName));
  const pick = own.find((x) => x.trackCount >= 7 && !/live|精選|best/i.test(x.collectionName)) || own[0];
  return pick ? { id: String(pick.collectionId), title: pick.collectionName, year: pick.releaseDate.slice(0, 4) } : null;
}
async function youtubeOf(listed, names) {
  const channels = [];
  if (listed) { const id = await channelOf(listed); if (id) channels.push({ id, listed: true }); }
  if (!channels.length) {
    const html = await text(`https://www.youtube.com/results?search_query=${encodeURIComponent(names[0])}&sp=EgIQAg%253D%253D`);
    for (const m of html.matchAll(/"channelRenderer":\{"channelId":"(UC[\w-]{22})","title":\{"simpleText":("(?:[^"\\]|\\.)*")/g)) {
      const title = JSON.parse(m[2]);
      if (names.some((n) => squash(title).includes(squash(n))) && !/歌迷|粉絲|fans?\b/i.test(title)) channels.push({ id: m[1], title });
    }
  }
  return Promise.all(channels.slice(0, 3).map(async (c) => ({ ...c, videos: videosIn(await text(`https://www.youtube.com/channel/${c.id}/videos`)) })));
}

async function find(name, { listed, spotifyId, en }) {
  const names = [...new Set([...spellings(name), ...(en ? [en] : [])])];
  const [sp, yts, aps] = await Promise.all([spotifyId ? spotifyOf(spotifyId) : null, youtubeOf(listed, names), applesOf(names)]);
  const out = { name, embeds: {}, links: {}, why: [], look: [] };
  const spSongs = sp?.songs || [];
  const score = (a) => shared(a.songs, spSongs) * 10 + Math.max(0, ...yts.map((y) => y.videos.filter((v) => inTitle(v.title, a.songs)).length));
  const ap = aps.sort((a, b) => score(b) - score(a))[0];
  const known = [...spSongs, ...(ap && score(ap) ? ap.songs : [])];
  const hits = (y, songs) => y.videos.filter((v) => inTitle(v.title, songs)).length;
  const yt = yts.sort((a, b) => hits(b, known) - hits(a, known))[0];
  const both = ap && sp ? shared(ap.songs, spSongs) : 0;
  const spYt = sp && yt ? hits(yt, spSongs) : 0;
  const apYt = ap && yt ? hits(yt, ap.songs) : 0;
  // Two songs in common, or one with the channel the festival itself links to.
  const enough = (n, y) => n >= 2 || (n >= 1 && !!y?.listed);
  if (sp) {
    if (both >= 2 || enough(spYt, yt)) { out.embeds.spotify = sp.id; out.links.spotify = `https://open.spotify.com/artist/${sp.id}`; out.why.push(`Spotify「${sp.name}」：與 Apple Music 同歌 ${both}、與 YouTube 同歌 ${spYt}`); }
    else out.look.push(`Spotify「${sp.name}」（${sp.id}）：與其他平台對不上，歌有 ${spSongs.slice(0, 4).join('、')}`);
  } else out.look.push(spotifyId ? 'Spotify 讀不到這個 ID' : '沒有 Spotify 藝人 ID');
  if (ap) {
    const album = both >= 2 || enough(apYt, yt) ? await albumOf(ap.id) : null;
    if (album) { out.embeds.appleMusic = album.id; if (/\/artist\/([^/]+\/)?\d+$/.test(ap.url)) out.links.apple = ap.url; out.why.push(`Apple Music《${album.title}》（${album.year}）：與 Spotify 同歌 ${both}、與 YouTube 同歌 ${apYt}`); }
    else out.look.push(`Apple Music「${ap.name}」（${ap.url}）：與其他平台對不上，歌有 ${ap.songs.slice(0, 4).join('、')}`);
  } else out.look.push('Apple Music 找不到同名藝人');
  if (yt) {
    const v = enough(Math.max(spYt, apYt), yt) ? bestVideo(yt.videos, known) : null;
    if (v && (await get(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${v.id}`)}&format=json`)).ok) {
      out.embeds.youtube = v.id;
      if (!listed) out.links.youtube = `https://www.youtube.com/channel/${yt.id}`;
      out.why.push(`YouTube「${v.title}」（${yt.listed ? '官方列的頻道' : `頻道 ${yt.title}`}）`);
    } else out.look.push(`YouTube 頻道 https://www.youtube.com/channel/${yt.id}：沒有對得上的影片（最近 ${yt.videos.length} 支）`);
  } else out.look.push('YouTube 找不到頻道');
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const slug = args[0];
  if (!slug || slug.startsWith('--')) { console.error('用法：node scripts/find-embeds.mjs <活動代號> [--list] [--spotify <檔案>] [--only <藝人> [--write]]'); process.exit(2); }
  if (args.includes('--write') && !opt('--only')) { console.error('--write 一次只寫一組：加 --only "<藝人>"（先給人看過再寫）'); process.exit(2); }
  const { dir, schedule, artists, lineup, tryout } = loadEvent(slug);
  const spotify = opt('--spotify') ? JSON.parse(fs.readFileSync(opt('--spotify'), 'utf8')) : {};
  const rows = schedule.length ? schedule.filter((s) => !s.note) : tryoutRows(tryout, lineup);
  const all = [...new Set(rows.flatMap((r) => artists[r.name]?.members || (artists[r.name] ? [r.name] : splitArtists(r.name))))];
  const none = all.filter((n) => !Object.keys(artists[n]?.embeds || {}).length);
  if (args.includes('--list')) { console.log(`有試聽 ${all.length - none.length} 組：${all.filter((n) => !none.includes(n)).join('、')}\n還沒有 ${none.length} 組：${none.join('、')}`); return; }
  const names = opt('--only') ? all.filter((n) => n === opt('--only')) : none;
  const act = new Map(lineup.map((a) => [a.name, a]));
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (next < names.length) {
      const n = names[next++];
      const listed = artists[n]?.links?.youtube || artists[n]?.social?.youtube || act.get(n)?.links?.youtube;
      const spotifyId = spotify[n] || artists[n]?.links?.spotify?.split('/').pop();
      results.push(await find(n, { listed, spotifyId, en: act.get(n)?.en }).catch((e) => ({ name: n, embeds: {}, links: {}, why: [], look: [`查詢失敗：${e.message}`] })));
    }
  }));
  results.sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name));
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
