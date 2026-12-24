// The step-by-step guides to an act (events/<slug>/data/guides.json, website only): checks them for validate.mjs and
// turns each into the small file the page loads when someone opens it (core/guide.js).
// The file keeps the format it is written in (CLAUDE.md, 「認識演出者」): { queue: [names], lessons: [guide] }, newest last.

import { hostOf, notASource, NOT_ALLOWED, under } from './sources.mjs';

// What a step plays: { youtube } or { spotifyAlbum }, as core/embed.js takes it. Null: not something that plays in the page.
export function playerOf(url) {
  const yt = /^https:\/\/(?:www\.youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&].*)?$/.exec(url || '');
  if (yt) return { youtube: yt[1] };
  const album = /^https:\/\/open\.spotify\.com\/(?:intl-[a-z]+\/)?album\/([A-Za-z0-9]{22})(?:\?.*)?$/.exec(url || '');
  return album ? { spotifyAlbum: album[1] } : null;
}

// The performer a guide is about, as this site writes the name: "洪榮宏 Chris Hung" is 洪榮宏 here.
// names: every performer and billing of the event.
export function guideName(name, names) {
  return names.has(name) ? name : [...names].filter((n) => name.startsWith(`${n} `)).sort((a, b) => b.length - a.length)[0] || '';
}

// "〈どうしよう〉官方 MV（2018）" → 〈どうしよう〉, 官方 MV, 2018
function work(title) {
  const m = /^(.*?)(?:（([^（）]*)）)?$/.exec(title.trim());
  const kind = /\s*((?:官方|動畫) MV|官方音訊)$/.exec(m[1]);
  return { title: m[1].replace(/\s*(?:(?:官方|動畫) MV|官方音訊)$/, '').replace(/^專輯/, '').trim(), kind: kind?.[1] || '', year: /^\d{4}/.exec(m[2] || '')?.[0] || '' };
}
// Compiled by fans: fine to use, but the guide has to say so (unsure).
const BY_FANS = /(^|\.)kprofiles\.com$/;
const KINDS = { MV: '官方 MV', 音訊: '官方音訊', 現場: '現場影像', 影片: '官方影片', 專輯: '專輯', EP: 'EP' };

// Words the guides do not use (Chi, 2026-12-24).
const NOT_SAID = ['入坑', '好入口'];
// A guide introduces, with facts and who said what; what to feel or listen for is the visitor's own (Chi, 2026-12-24).
const NOT_LED = ['聽聽看', '找找看', '試著', '注意', '邊聽', '邊看', '你'];
// No rankings: awards and how often something was played may be on record, not who came before whom (Chi, 2026-12-24).
const RANKED = /第\s*\d+\s*名|冠軍|亞軍|排行榜|名次|Oricon/i;
// The names of works are what they are, and a 迷你專輯 is only small.
const plain = (s) => s.replace(/〈[^〉]*〉|《[^》]*》|迷你/g, '');
const UNSHOWN = /^(first|why|taiwanNote)\b/;

// Every sentence of a guide that a visitor can read, with where it is.
function* texts(v, at) {
  if (typeof v === 'string') yield [at, v];
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!['id', 'url', 'src', 'q'].includes(k)) yield* texts(x, at ? `${at}.${k}` : k);
}

export function checkGuides({ guides, names, err }) {
  if (!guides) return;
  if (!Array.isArray(guides.lessons) || !guides.lessons.length) { err('guides.json: lessons 要是陣列，至少一份指南（沒有就刪掉這個檔案）'); return; }
  if (guides.queue !== undefined && (!Array.isArray(guides.queue) || guides.queue.some((n) => typeof n !== 'string'))) err('guides.json: queue 要是名稱的陣列');
  const ids = new Set();
  for (const g of guides.lessons) {
    const at = `guides.json "${g?.name || g?.id || '?'}"`;
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(g.id || '')) { err(`${at}: id 要是小寫英文、數字和連字號（會變成檔名）`); continue; }
    if (ids.has(g.id)) err(`${at}: id "${g.id}" 重複`);
    ids.add(g.id);
    if (!g.name || !guideName(g.name, names)) err(`${at}: 陣容裡沒有這個名字`);
    if (!g.oneLine) err(`${at}: 缺少 oneLine（一句話介紹）`);
    if (!Array.isArray(g.summary) || !g.summary.length) err(`${at}: 缺少 summary`);
    // Empty on purpose, not forgotten: an act without official works of its own (first is null then).
    if (!Array.isArray(g.route)) err(`${at}: 缺少 route（一步一步聽什麼；查不到本人的官方作品就放空陣列）`);
    else if (!g.route.length && g.first) err(`${at}: route 是空的，first 也要是 null`);
    (g.route || []).forEach((r, i) => {
      for (const k of ['step', 'title', 'kind', 'listen']) if (!r[k]) err(`${at}: 第 ${i + 1} 步缺少 ${k}`);
      if (r.kind && !KINDS[r.kind]) err(`${at}: 第 ${i + 1} 步的 kind "${r.kind}" 要是 ${Object.keys(KINDS).join('、')}`);
      if (!playerOf(r.url)) err(`${at}: 第 ${i + 1} 步的 url 要是 YouTube 影片或 Spotify 專輯`);
    });
    for (const m of g.more || []) if (m.url && !/^https:\/\//.test(m.url)) err(`${at}: more "${m.title}" 的 url 要是 https 網址`);
    const srcs = Object.entries(g.srcs || {});
    if (g.unsure !== undefined && (typeof g.unsure !== 'string' || !g.unsure.trim())) err(`${at}: unsure 要寫出哪裡不確定、為什麼（確定的就不要有這一欄）`);
    if (!g.unsure && srcs.some(([, s]) => BY_FANS.test(hostOf(s?.url)))) err(`${at}: 有樂迷整理的來源，要寫 unsure（頁面用橘色字提醒）`);
    if (!srcs.length) err(`${at}: 沒有資料來源（srcs）`);
    for (const [k, s] of srcs) if (!/^https:\/\//.test(s?.url || '')) err(`${at}: 來源 ${k} 要是 https 網址`);
    for (const x of [...(g.love || []), ...(g.taiwan || [])]) if (x.src && !g.srcs?.[x.src]) err(`${at}: 來源 "${x.src}" 不在 srcs 裡`);
    // A source that says no (sources.mjs). Links to works may go to YouTube and Spotify; to a site on that list, not.
    for (const [k, x] of srcs) { const why = notASource(x?.url); if (why) err(`${at}: 來源 ${k}（${hostOf(x.url)}）不能用：${why}`); }
    for (const u of [...(g.route || []), ...(g.more || [])].map((x) => x.url)) if (Object.keys(NOT_ALLOWED).some((n) => under(hostOf(u), n))) err(`${at}: 不放這個網站的連結（${u}）`);
    for (const x of g.why || []) for (const k of [x.src || []].flat()) if (!g.srcs?.[k]) err(`${at}: 來源 "${k}" 不在 srcs 裡`);
    for (const [where, s] of texts(g, '')) for (const w of [...NOT_SAID, ...(UNSHOWN.test(where) ? [] : NOT_LED)]) if ((NOT_LED.includes(w) ? plain(s) : s).includes(w)) err(`${at}: ${where} 有「${w}」，換一個說法（「${s.slice(0, 24)}…」）`);
    for (const [where, s] of texts(g, '')) if (!UNSHOWN.test(where) && RANKED.test(s)) err(`${at}: ${where} 寫了排名（「${s.slice(0, 24)}…」），指南不寫排名`);
    if (g.music?.chart?.length) err(`${at}: 指南不放名次圖表，把 music.chart 拿掉`);
  }
}

// day1: the festival's first day, YYYY-MM-DD: 來台演出 lists the shows before it, not the festival itself.
export function guideFiles({ guides, names, day1 = '9999', codes = {} }) {
  if (!guides) return null;
  const files = guides.lessons.map((g) => {
    const src = (k) => g.srcs?.[k]?.url;
    const shows = (g.taiwan || []).flatMap((x) => {
      const d = /^(\d{4})(?:\/(\d{1,2})(?:\/(\d{1,2}))?)?/.exec(x.d || ''); // the year alone will do
      return d && [d[1], (d[2] || '1').padStart(2, '0'), (d[3] || '1').padStart(2, '0')].join('-') < day1 ? [{ d: x.d, t: x.t, src: src(x.src) }] : [];
    });
    return {
      id: g.id, name: guideName(g.name, names), oneLine: g.oneLine, unsure: g.unsure, summary: g.summary,
      steps: g.route.map((r) => {
        const w = work(r.kind === 'EP' ? r.title.replace(/^EP(?=《)/, '') : r.title);
        return { step: r.step, title: w.title, kind: w.kind || KINDS[r.kind], year: w.year, by: r.by, url: r.url, play: playerOf(r.url), listen: r.listen };
      }),
      more: (g.more || []).map((m) => { const w = work(m.title); return { title: w.title, kind: w.kind, note: m.note, url: m.url || undefined }; }),
      love: (g.love || []).map((x) => ({ h: x.h, t: x.t, who: x.who, src: src(x.src) })),
      shows,
      genres: g.music?.genres || [], music: g.music?.text || '',
      members: g.facts?.members || [],
      sources: [...new Set(Object.values(g.srcs || {}).map((s) => s.url))],
    };
  });
  const done = new Set(guides.lessons.map((g) => g.name));
  return {
    files,
    // In the page from the start: enough for the buttons and the list of guides. Newest first.
    index: {
      list: files.map(({ id, name, oneLine, unsure, steps }) => ({ id, code: codes[id], name, oneLine, steps: steps.length, ...(unsure && { unsure: true }) })).reverse(),
      next: (guides.queue || []).filter((n) => !done.has(n)).slice(0, 5),
    },
  };
}
