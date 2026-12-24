// Where facts may come from, and how this repo's scripts read other sites. One list, used by validate.mjs (intros and
// guides), the scripts that read pages, and the hook in .claude/hooks (.claude/skills/artist-guide, 「來源」).
// A site is out only when it says so itself: its terms forbid quoting, AI use or automated reading, or its robots.txt
// keeps assistants out. A site that says nothing may be used: facts in our own words, with a link to the page.

export const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
export const under = (host, site) => host === site || host.endsWith(`.${site}`);

// site → what it says (read 2026-12-24). Subdomains count too.
export const NOT_ALLOWED = {
  'streetvoice.com': '條款：引用要先取得書面同意（吹音樂、街聲都是）',
  'storm.mg': '條款：不得用於 AI、彙整或自動擷取',
  'udn.com': '條款：未經同意不得用 AI 或軟體使用內容',
  'music-tw.line.me': '條款：不得用於 AI 相關用途（LINE MUSIC）',
  'playmusic.tw': '條款：引用要先取得同意',
  'memeon-music.com': '條款：引用要先取得同意',
  'flipermag.com': '條款：未經同意不得擷取或重製',
  'taipeitimes.com': '條款：翻譯和轉載要先取得同意',
  'spinmagazine.com': '條款：不允許個人閱讀以外的用途',
  'bitetone.com': '條款：只允許個人留存',
  'tw.news.yahoo.com': '條款：不得用自動化方式存取',
  'news.yahoo.co.jp': 'robots.txt 不讓 AI 助理讀取',
  'khan.co.kr': 'robots.txt 不讓 AI 助理讀取',
  'sonymusic.co.jp': 'robots.txt 不讓 AI 助理讀取',
  'pastemagazine.com': 'robots.txt 不讓 AI 助理讀取',
  'qobuz.com': 'robots.txt 不讓 AI 助理讀取',
  'chinatimes.com': 'robots.txt 不讓 AI 助理讀取',
  'niewmedia.com': '條款：不得用程式讀取或資料探勘',
  'substack.com': '條款：不得用自動化方式讀取',
  'toysfactory.co.jp': '條款：私人使用以外要先取得同意',
  'newtalk.tw': 'robots.txt 不讓 AI 讀取',
};
// Whose pictures may not even be shown from their own address: the terms say no use without permission. Link to the page.
export const NO_PICTURES = {
  'vagabondfest.com': '官網條款：圖片未經授權不得使用',
  'shoplineapp.com': '浪人祭官網的圖放在這裡，條款：未經授權不得使用',
  'shoplineimg.com': '浪人祭官網的圖放在這裡，條款：未經授權不得使用',
  'cdninstagram.com': 'Instagram 的圖片網址不能拿來放在別的網站',
  'fbcdn.net': 'Instagram 和 Facebook 的圖片網址不能拿來放在別的網站',
};
export const notAPicture = (url) => { const s = Object.keys(NO_PICTURES).find((x) => under(hostOf(url), x)); return s ? NO_PICTURES[s] : ''; };
// Fine to link to and to embed; their pages are not to be read by a program, so nothing is quoted from them either.
const PLAYERS = { 'youtube.com': 'YouTube', 'youtu.be': 'YouTube', 'open.spotify.com': 'Spotify' };

// Why this address cannot be a source, or '' when it can.
export function notASource(url) {
  const host = hostOf(url);
  const site = Object.keys(NOT_ALLOWED).find((s) => under(host, s));
  if (site) return NOT_ALLOWED[site];
  const player = Object.keys(PLAYERS).find((s) => under(host, s));
  return player ? `${PLAYERS[player]} 的頁面不能用程式讀，只能放連結和播放器` : '';
}
// Why a program must not read this address, or ''. The players' official lookup (oEmbed) is made for programs.
export const notReadable = (url) => (/^https:\/\/(www\.youtube|open\.spotify)\.com\/oembed\?/.test(url) ? '' : notASource(url));

// Says what it is: a script, not a person's browser.
export const UA = 'link-check/1.0 (automated)';
const ASSISTANTS = ['claude-user', 'claude-web', 'anthropic-ai'];
// robots.txt: may a program like this read the path? The group for assistants when there is one, else the one for all; a
// site that keeps training out but says in the same file that answering from it or referring to it is fine means us too.
export function robotsAllow(txt, path) {
  const welcome = /^\s*content-signal:.*(ai-input\s*=\s*yes|use\s*=\s*reference)/im.test(txt);
  const groups = [];
  let open = false;
  for (const line of String(txt).split('\n')) {
    const m = /^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i.exec(line);
    if (!m) continue;
    const [key, value] = [m[1].toLowerCase(), m[2].trim()];
    if (key === 'user-agent') { if (!open) groups.push({ who: [], rules: [] }); groups.at(-1).who.push(value.toLowerCase()); open = true; } else { open = false; if (value) groups.at(-1)?.rules.push([key, value]); }
  }
  const named = welcome ? [] : groups.filter((g) => g.who.some((w) => ASSISTANTS.includes(w)));
  const rules = (named.length ? named : groups.filter((g) => g.who.includes('*'))).flatMap((g) => g.rules);
  const hit = (rule) => new RegExp(`^${rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')}`).test(path);
  // The longest rule that fits wins; allow wins a tie.
  const best = rules.filter(([, r]) => hit(r)).sort((a, b) => b[1].length - a[1].length || (a[0] === 'allow' ? -1 : 1))[0];
  return !best || best[0] === 'allow';
}
const robots = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One request, tried again when the site is busy. status 0: no answer; 429: still busy.
export async function get(url, opts = {}) {
  const why = notReadable(url);
  if (why) throw new Error(`不讀 ${url}：${why}`);
  let r;
  for (let i = 0; i < 3; i++) {
    r = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'zh-TW,en;q=0.8' }, ...opts }).catch((e) => ({ ok: false, status: 0, error: e }));
    if (r.status !== 429 && r.status !== 0) return r;
    if (i < 2) await sleep(1500 * (i + 1));
  }
  return r;
}
// A page of someone else's site, when its robots.txt lets a program in. { text, why }: why it could not be read.
export async function page(url) {
  const why = notReadable(url);
  if (why) return { text: '', why };
  const { origin, pathname, search } = new URL(url);
  if (!robots.has(origin)) robots.set(origin, get(`${origin}/robots.txt`).then((r) => (r.ok ? r.text() : '')));
  if (!robotsAllow(await robots.get(origin), pathname + search)) return { text: '', why: 'robots.txt 不讓程式讀' };
  const r = await get(url);
  return r.ok ? { text: await r.text(), why: '' } : { text: '', why: `打不開（${r.status}）` };
}

// Apple's Search API: made for this, about 20 requests a minute. One at a time.
let queue = Promise.resolve();
let last = 0;
export function itunes(query) {
  const p = queue.then(async () => {
    await sleep(Math.max(0, last + 3100 - Date.now()));
    const r = await get(`https://itunes.apple.com/${query}`);
    last = Date.now();
    if (!r.ok) throw new Error(`Apple Music 沒有回應（${r.status}）`);
    return (await r.json()).results || [];
  });
  queue = p.catch(() => {});
  return p;
}
// What an official player lookup says: { ok, status, title, author_name, author_url }.
export async function oembed(kind, url) {
  const at = kind === 'youtube' ? 'https://www.youtube.com/oembed?format=json&url=' : 'https://open.spotify.com/oembed?url=';
  const r = await get(at + encodeURIComponent(url));
  return { ok: r.ok, status: r.status, ...(r.ok ? await r.json() : {}) };
}
