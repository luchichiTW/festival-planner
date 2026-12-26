// Pages that read without JavaScript, for events with features.pages: the timetable as text inside the app page,
// one page per artist with an intro or links, the "make your own with Claude" page, and what goes with them —
// per-page metadata, schema.org structured data (JSON-LD), a Markdown copy of each page, sitemap.xml and the
// _headers rules that point each page to its Markdown copy. Search engines, link previews, screen readers and
// assistants that fetch a page without running scripts get the same facts the app shows.
import fs from 'node:fs';
import path from 'node:path';
import { faqJsonLd, webAppJsonLd, staticAbout, PRIVACY_PATH } from './copy.mjs';

const DOW = '日一二三四五六';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// JSON that is safe inside a <script> element.
const ld = (v) => JSON.stringify(v, null, 0).replace(/</g, '\\u003c');
const split = (name) => name.split(/\s+(?:ft\.|×)\s+/).map((a) => a.trim()).filter(Boolean);
export const mdEsc = (s) => String(s ?? '').replace(/([\\`*_[\]<>|])/g, '\\$1');
const ymd = (iso) => iso.replace(/-/g, '/');
const md = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${m}/${d}`; };
const dow = (iso) => { const [y, m, d] = iso.split('-').map(Number); return DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]; };
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const PLAT = { spotify: 'Spotify', apple: 'Apple Music', youtube: 'YouTube' };
const PICK = { spotifyTrack: 'Spotify', appleMusicSong: 'Apple Music', youtube: 'YouTube' };
const pickURL = (k, id) => (k === 'spotifyTrack' ? `https://open.spotify.com/track/${id}`
  : k === 'appleMusicSong' ? `https://music.apple.com/tw/album/${id.split('?i=')[0]}?i=${id.split('?i=')[1]}`
    : `https://www.youtube.com/watch?v=${id}`);

// Making one for another festival (README 「自己做一個」, /claude/ and each event's /<slug>/claude/): the AI only turns the
// pictures into timetable.json, scripts/new-event.mjs checks it and makes the page. One prompt for Claude alone (the
// planner becomes an artifact), one for a copy of this repo on GitHub (the planner gets its own address).
const REPO = 'https://github.com/luchichiTW/festival-planner';
export const GUIDE_PAGE = 'https://chiparashi.tw/claude/';
const PROMPT_FESTIVAL = `活動：（活動名稱、日期、地點）
官方時間表的圖片我附上了。
官方公布的演出者文字名單：（貼在這裡；沒有就刪掉這一行）`;
const PROMPT_FESTIVAL_EN = `Festival: (name, dates, place)
I attached the official timetable pictures.
The official list of performers as text: (paste it here, or delete this line)`;
const READ_TWICE = '圖要讀兩次，第二次由沒看過第一次結果的 AI 讀。看不清楚的地方直接問我，不要猜。';
const READ_TWICE_EN = 'Read the pictures twice, the second time by an AI that has not seen the first result. Ask me about anything you cannot read; do not guess.';
const TELL_ME = '最後把程式列出的「請把這幾點原樣告訴使用者」告訴我。';
const TELL_ME_EN = 'At the end, tell me the points the script lists for the user, in English.';

export const claudePrompt = () => `請讀 ${GUIDE_PAGE} ，用那裡的公開程式幫我做一個音樂祭排團工具。
${PROMPT_FESTIVAL}

1. 用 git clone --depth 1 ${REPO} 下載，照 README「自己做一個」的「給 AI 的步驟」一步一步做。不要自己寫網頁，也不要改程式。
2. ${READ_TWICE}
3. 檢查通過後，把 dist-artifact/ 裡的 index.html 原樣做成 artifact，開 db 和 user 能力，讓選好的演出存在我的帳號裡。
4. ${TELL_ME}`;
export const claudePromptEn = () => `Read ${GUIDE_PAGE} and use the public code there to make a festival planner for me.
${PROMPT_FESTIVAL_EN}

1. Run git clone --depth 1 ${REPO} and follow the README, section 「自己做一個」, 「給 AI 的步驟」, step by step. Do not write a page of your own or change the code.
2. ${READ_TWICE_EN}
3. Once the checks pass, turn index.html in dist-artifact/ into an artifact exactly as it is, with the db and user capabilities, so my picks are saved to my account.
4. ${TELL_ME_EN}`;

export const githubPrompt = () => `請照這個 repo 的 README「自己做一個」的「給 AI 的步驟」，幫我做一個音樂祭排團工具。
${PROMPT_FESTIVAL}

1. 一步一步做，不要自己寫網頁，也不要改程式。
2. ${READ_TWICE}
3. 檢查通過後，把 events/ 裡新的資料夾 commit，push 到 main。等 GitHub Actions 的「Pages」跑完，把網址給我。
4. ${TELL_ME}`;
export const githubPromptEn = () => `Follow the README of this repo, section 「自己做一個」, 「給 AI 的步驟」, and make a festival planner for me.
${PROMPT_FESTIVAL_EN}

1. Go step by step. Do not write a page of your own or change the code.
2. ${READ_TWICE_EN}
3. Once the checks pass, commit the new folder in events/ and push it to main. When the “Pages” run in GitHub Actions is done, give me the address.
4. ${TELL_ME_EN}`;
export const PROMPT_NOTE = [
  '「（　）」裡換成你的音樂祭，附上文字名單最不會出錯。Claude 連不到 GitHub 時，下載 main.zip 附給它。Claude 請你開新對話再讀一次圖時，照做會更準。',
  'Replace the parts in brackets with your festival; the list of performers as text is what helps most. If Claude cannot reach GitHub, download main.zip and attach it. If Claude asks you to have the pictures read again in a new conversation, do: it catches misread names.',
];
// Before that prompt: [中文, English], also in the README.
export const GITHUB_STEPS = [
  [`打開 ${REPO} ，按「Use this template」→「Create a new repository」，選 Public。沒有這個按鈕就按「Fork」。`, `Open ${REPO} and press “Use this template” → “Create a new repository”, Public. If the button is not there, press “Fork”.`],
  ['在你的 repo 打開 Settings → Pages，Source 選「GitHub Actions」。用 Fork 的話，再到 Actions 頁按一次啟用。', 'In your repo, open Settings → Pages and set Source to “GitHub Actions”. With a fork, also enable workflows on the Actions tab.'],
  ['用 Claude Code 打開你的 repo，把時間表的圖檔放進資料夾，貼上下面這段。', 'Open your repo in Claude Code, put the timetable pictures in its folder, and paste the prompt below.'],
];

// What a Claude page links to: [url, label, 中文說明, English].
export function claudeFiles() {
  return [
    [`${REPO}#自己做一個`, 'README「自己做一個」', '給 AI 的步驟，和 timetable.json 的寫法。', 'The steps for the AI, and how timetable.json is written (in Chinese).'],
    [`${REPO}/blob/main/scripts/new-event.mjs`, 'scripts/new-event.mjs', '檢查時間表、比對兩次讀的結果，全部通過才產生網站。', 'Checks the timetable and compares the two readings; makes the planner only when everything passes.'],
    [`${REPO}/blob/main/scripts/crop.py`, 'scripts/crop.py', '把圖照舞台切開放大，字才讀得準。', 'Cuts the picture by stage and enlarges it, so the names can be read.'],
    [`${REPO}/archive/refs/heads/main.zip`, 'main.zip', '整個 repo，約 2 MB。Claude 連不到 GitHub 時，下載下來附給它。', 'The whole repo, about 2 MB. If Claude cannot reach GitHub, download it and attach it.'],
    [`${REPO}/blob/main/CLAUDE.md`, 'CLAUDE.md', '想自己加介紹、試聽或改外觀時看：資料格式和每個活動都適用的規則。', 'For adding intros, players or a look of your own: the data format and the rules every event follows.'],
    [REPO, REPO.replace('https://', ''), '全部的程式，MIT 授權。', 'All the code, MIT licence.'],
  ];
}
// The rules for whoever makes one of their own, on a Claude page: [中文, English]. The short form of CLAUDE.md
// 「每個活動都適用的規則」; change both together.
export const CLAUDE_RULES = [
  ['時間表、陣容和連結只放官方公布的。查不到、不確定就留空，不推測。', 'Timetable, line-up and links: only what the festival has announced. Leave blank what you cannot confirm; do not guess.'],
  ['簡介用自己的話寫事實，附上來源，不整段抄。', 'Write intros in your own words, facts only, with sources. Do not copy passages.'],
  ['不放藝人照片、宣傳圖和歌詞。地圖和時間表原圖放官網連結。', 'No artist photos, promotional pictures or lyrics. Link to the official map and timetable pictures.'],
  ['條款或 robots.txt 標明不能用的網站，不拿來當來源。', 'Do not use a site whose terms or robots.txt say it may not be used.'],
  ['表演者可能是一個人，寫「這場」「這組」，不叫「團」。', 'A performer may be one person: say “act” or “set”, not “band”.'],
  ['寫明演出異動以主辦方公告為準，畫面不要讓人以為是官方網站。', 'Say that the festival’s own announcements come first, and do not make it look like the official site.'],
];
// What the planner does, on a Claude page: [中文, English].
export const CLAUDE_FEATURES = [
  ['舞台 × 時間的時間表，點一下加入「我的」。', 'A stage-by-time timetable; tap a show to add it to your schedule.'],
  ['撞場時分組，選一場去；也可以抽籤決定。', 'Clashing shows are grouped: pick one, or let a draw decide.'],
  ['活動當天標出現在時間和下一場。', 'On festival days it marks the current time and what is next.'],
  ['搜尋演出，深色和淺色，中文和英文介面。', 'Search, dark and light, in Chinese and English.'],
  ['放在自己的網址時：加到手機主畫面，沒有網路也能開。', 'At an address of your own: add it to your home screen and it opens without a connection.'],
];

export function hasPage(a) { return !!(a && a.slug && (a.bio || Object.keys(a.links || {}).length)); }

export function makePages({ ev, og, schedule, artists, site, out, pageCSS, guides }) {
  const base = ev.urls.site;
  const stage = (id) => ev.stages.find((s) => s.id === id);
  const dayOf = (s) => ev.days[s.day - 1];
  const dayLabel = (d) => `${d.label}・${md(d.date)}（${dow(d.date)}）`;
  const when = (s) => `${dayLabel(dayOf(s))} ${s.start}–${s.end}`;
  const iso = (s, t) => `${dayOf(s).date}T${t}:00+08:00`;
  const people = (s) => (s.note ? (artists[s.name] ? [s.name] : []) : split(s.name));
  const enOf = (name) => {
    for (const s of schedule) { const i = split(s.name).indexOf(name); const en = split(s.en || '')[i]; if (i >= 0 && en && en !== name) return en; }
    return '';
  };
  const showsOf = (name) => schedule.filter((s) => people(s).includes(name)).sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
  const dataDate = ymd(ev.dataDate);
  const official = ev.organizer?.url || ev.urls.official;
  const sourceLine = `時間表取自${ev.shortName}官方公告（${dataDate}）。演出異動以主辦方現場公告為準。`;
  const repo = ev.urls.repo || 'https://github.com/luchichiTW/festival-planner';
  const pages = []; // { path, title } for the sitemap

  /* ---------- structured data ---------- */
  const festId = `${base}#festival`;
  const place = (name) => ({
    '@type': 'Place', name,
    address: { '@type': 'PostalAddress', addressLocality: ev.venue.locality, addressRegion: ev.venue.region, addressCountry: ev.venue.country },
  });
  const organizer = { '@type': 'Organization', name: ev.organizer.name, url: ev.organizer.url };
  const performer = (name, talk) => {
    const a = artists[name];
    const links = Object.values(a?.links || {});
    return { '@type': talk ? 'Person' : 'MusicGroup', name, ...(hasPage(a) ? { url: `${base}artists/${a.slug}/` } : {}), ...(links.length ? { sameAs: links } : {}) };
  };
  const showLd = (s) => {
    const first = artists[people(s)[0]];
    return {
      '@type': s.note ? 'Event' : 'MusicEvent',
      identifier: s.id,
      name: s.note ? `${s.note}（${s.name}）` : s.name,
      startDate: iso(s, s.start), endDate: iso(s, s.end),
      eventStatus: 'https://schema.org/EventScheduled',
      eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
      location: place(`${ev.shortName} ${stage(s.stage).name}・${ev.venue.name}`),
      performer: people(s).map((n) => performer(n, !!s.note)),
      organizer,
      superEvent: { '@id': festId },
      url: hasPage(first) ? `${base}artists/${first.slug}/` : `${base}#show-${s.id}`,
    };
  };
  const festival = (withShows) => ({
    '@type': 'Festival', '@id': festId, name: ev.name, ...(ev.nameEn ? { alternateName: ev.nameEn } : {}),
    url: official, startDate: ev.days[0].date, endDate: ev.days.at(-1).date,
    eventStatus: 'https://schema.org/EventScheduled', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: place(ev.venue.name), organizer,
    ...(ev.urls.tickets ? { offers: { '@type': 'Offer', url: ev.urls.tickets } } : {}),
    ...(withShows ? { subEvent: schedule.map(showLd) } : {}),
  });
  const webPage = (p, name, description, extra = {}) => ({
    '@type': 'WebPage', '@id': `${base}${p}#page`, url: base + p, name, description, inLanguage: ev.lang, dateModified: ev.dataDate,
    isPartOf: { '@type': 'WebSite', name: 'chiparashi', url: new URL('/', base).href }, ...extra,
  });

  /* ---------- page head: title, description, canonical, preview, Markdown copy, JSON-LD ---------- */
  const head = (p, title, description, graph) => [
    `<link rel="canonical" href="${base + p}">`,
    '<link rel="alternate" type="text/markdown" href="index.md">',
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${esc(ev.name)} 排團工具">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${base + p}">`,
    ...(og ? [`<meta property="og:image" content="${base}${og.name}">`, `<meta property="og:image:width" content="${og.width}">`, `<meta property="og:image:height" content="${og.height}">`] : []),
    '<meta property="og:locale" content="zh_TW">',
    '<meta name="twitter:card" content="summary_large_image">',
    `<script type="application/ld+json">${ld({ '@context': 'https://schema.org', '@graph': graph })}</script>`,
  ].join('\n');

  /* ---------- the app page: the timetable as text, for readers without JavaScript ---------- */
  const nameHTML = (s) => {
    if (s.note) {
      const a = artists[s.name];
      return `${esc(s.note)}（${hasPage(a) ? `<a href="artists/${a.slug}/">${esc(s.name)}</a>` : esc(s.name)}）`;
    }
    const parts = s.name.split(/(\s+(?:ft\.|×)\s+)/);
    return parts.map((x) => { const a = artists[x.trim()]; return hasPage(a) ? `<a href="artists/${a.slug}/">${esc(x)}</a>` : esc(x); }).join('');
  };
  const staticBlock = [
    '<section class="static" id="static" aria-label="文字版時間表">',
    `  <h2>${esc(ev.name)} 時間表</h2>`,
    `  <p>${esc(ev.subtitle || '')}。${esc(sourceLine)}</p>`,
    ...ev.days.map((d, i) => [
      `  <div class="static-day"><h3>${esc(dayLabel(d))}</h3>`,
      ...ev.stages.filter((st) => schedule.some((s) => s.day === i + 1 && s.stage === st.id)).map((st) => [
        `    <div class="static-stage"><h4>${esc(st.name)}</h4><ul>`,
        ...schedule.filter((s) => s.day === i + 1 && s.stage === st.id).sort((a, b) => a.start.localeCompare(b.start))
          .map((s) => `      <li id="show-${s.id}"><time datetime="${iso(s, s.start)}">${s.start}–${s.end}</time> ${nameHTML(s)}</li>`),
        '    </ul></div>',
      ].join('\n')),
      '  </div>',
    ].join('\n')),
    staticAbout(guides),
    `  <p><a href="claude/">用 Claude 做你自己的排團工具</a>・<a href="${PRIVACY_PATH}">隱私說明</a>・<a href="${esc(official)}">${esc(ev.shortName)}官方網站</a></p>`,
    '</section>',
    '<!-- /static -->',
  ].join('\n');
  const appTitle = `${ev.name} 排團工具：時間表、選團、撞團抽籤`;
  const appDesc = `${ev.name}（${ev.subtitle}）排團工具：${schedule.length} 場演出的時間表與藝人介紹，選想看的團、撞團抽籤。離線可用、免註冊、不蒐集個資。`;
  const appHead = head('', appTitle, appDesc, [webPage('', appTitle, appDesc, { about: { '@id': festId } }), festival(true), webAppJsonLd({ name: `${ev.name} 排團工具`, url: base, lang: ev.lang }), faqJsonLd(guides)]);
  const appMd = [
    `# ${ev.name} 時間表`, '',
    `${ev.subtitle}。${sourceLine}`, '',
    `- 排團工具：${base}`, `- 官方網站：${official}`, ...(ev.urls.tickets ? [`- 售票：${ev.urls.tickets}`] : []), `- 用 Claude 做你自己的：${base}claude/`, '',
    ...ev.days.flatMap((d, i) => [
      `## ${dayLabel(d)}`, '',
      ...ev.stages.filter((st) => schedule.some((s) => s.day === i + 1 && s.stage === st.id)).flatMap((st) => [
        `### ${st.name}`, '',
        ...schedule.filter((s) => s.day === i + 1 && s.stage === st.id).sort((a, b) => a.start.localeCompare(b.start)).map((s) => {
          const who = s.note ? `${mdEsc(s.note)}（${mdEsc(s.name)}）` : mdEsc(s.name);
          const a = artists[people(s)[0]];
          return `- ${s.start}–${s.end} ${hasPage(a) ? `[${who}](${base}artists/${a.slug}/)` : who}`;
        }), '',
      ]),
    ]),
  ].join('\n');
  fs.writeFileSync(path.join(site, 'index.md'), appMd);
  pages.push({ path: '' });

  /* ---------- shared shell for the other pages ---------- */
  const themeBoot = `<script>try{var t=localStorage.getItem(${JSON.stringify(`fp:${ev.slug}:theme`)});if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}</script>`;
  const shell = ({ p, title, description, graph, body, up }) => `<!doctype html>
<html lang="${esc(ev.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="${esc(ev.icons?.themeColor || ev.theme.dark.bg)}">
${head(p, title, description, graph)}
${ev.icons?.png?.['180'] ? `<link rel="apple-touch-icon" href="${up}icon-180.png">` : ''}
${ev.icons?.png?.['192'] ? `<link rel="icon" href="${up}icon-192.png" sizes="192x192" type="image/png">` : ''}
<link rel="stylesheet" href="${up}page.css">
${themeBoot}
</head>
<body>
<header class="pg-top"><a class="pg-brand" href="${up}">${esc(ev.wordmark?.text || ev.shortName)}<small>${esc(ev.wordmark?.sub || '')}</small></a><span class="pg-sub">排團工具</span></header>
<main class="pg">
${body}
</main>
<footer class="pg-foot"><p>${esc(sourceLine)}</p><p><a href="${up}">打開排團工具</a>・<a href="${up}claude/">用 Claude 做你自己的</a>・<a href="${PRIVACY_PATH}">隱私說明</a>・<a href="${esc(official)}">官方網站</a></p></footer>
</body>
</html>
`;
  fs.writeFileSync(path.join(site, 'page.css'), pageCSS);

  /* ---------- one page per artist with an intro or links ---------- */
  for (const [name, a] of Object.entries(artists)) {
    if (!hasPage(a)) continue;
    const p = `artists/${a.slug}/`;
    const en = enOf(name);
    const shows = showsOf(name);
    const first = shows[0];
    const where = first ? `${when(first)} ${stage(first.stage).name}` : '';
    const lede = (a.bio || '').split('\n')[0];
    const title = `${name}｜${ev.name} 演出時間與介紹`;
    const description = `${name}${en ? `（${en}）` : ''}在${ev.name}的演出${first ? `：${where}` : ''}。${lede.slice(0, 90)}${lede.length > 90 ? '…' : ''}`.trim();
    const picks = Object.entries(a.picks || {}).filter(([k]) => a.embeds?.[k]);
    const showRows = shows.map((s) => `<li><span class="pg-stage" style="--c: var(--stage-${esc(s.stage)})">${esc(stage(s.stage).name)}</span><span class="pg-when">${esc(when(s))}</span>${s.name !== name ? `<span class="pg-bill">${esc(s.note ? `${s.note}（${s.name}）` : s.name)}</span>` : ''}<a class="pg-btn" href="../../#show-${esc(s.id)}">在時間表上看</a></li>`).join('\n');
    const srcs = (list) => list.map((u) => `<a href="${esc(u)}">${esc(host(u))}</a>`).join('、');
    const body = [
      `<p class="pg-kicker">${esc(ev.name)} 演出藝人</p>`,
      `<h1>${esc(name)}</h1>`,
      en ? `<p class="pg-en" lang="en">${esc(en)}</p>` : '',
      shows.length ? `<section><h2>演出時間</h2><ul class="pg-shows">\n${showRows}\n</ul></section>` : '',
      `<section><h2>介紹</h2>${a.bio ? `${a.bio.split('\n').map((l) => `<p>${esc(l)}</p>`).join('')}${a.sources?.length ? `<p class="pg-src">資料來源：${srcs(a.sources)}</p>` : ''}` : '<p class="pg-none">目前沒有找到可靠的介紹資料。</p>'}</section>`,
      picks.length ? `<section><h2>推薦曲目</h2><ul class="pg-picks">\n${picks.map(([k, pk]) => `<li><p class="pg-song"><a href="${esc(pickURL(k, a.embeds[k]))}">${esc(pk.title)}</a><span class="pg-plat">${PICK[k]}</span></p><p>${esc(pk.why)}</p>${pk.sources?.length ? `<p class="pg-src">來源：${srcs(pk.sources)}</p>` : ''}</li>`).join('\n')}\n</ul></section>` : '',
      Object.keys(a.links || {}).length ? `<section><h2>串流平台</h2><p class="pg-links">${Object.entries(a.links).map(([k, u]) => `<a href="${esc(u)}">${PLAT[k] || esc(k)}</a>`).join('')}</p></section>` : '',
    ].filter(Boolean).join('\n');
    const who = { '@type': first?.note ? 'Person' : 'MusicGroup', '@id': `${base}${p}#artist`, name, ...(en ? { alternateName: en } : {}), url: base + p, ...(a.bio ? { description: a.bio.replace(/\n/g, ' ') } : {}), ...(Object.keys(a.links || {}).length ? { sameAs: Object.values(a.links) } : {}) };
    const graph = [webPage(p, title, description, { about: { '@id': who['@id'] } }), who, ...shows.map((s) => ({ ...showLd(s), superEvent: festival(false) }))];
    fs.mkdirSync(path.join(site, p), { recursive: true });
    fs.writeFileSync(path.join(site, p, 'index.html'), shell({ p, title, description, graph, body, up: '../../' }));
    const mdPage = [
      `# ${name}${en ? `（${en}）` : ''}`, '',
      `${ev.name} 演出藝人。${sourceLine}`, '',
      ...(shows.length ? ['## 演出時間', '', ...shows.map((s) => `- ${when(s)} ${stage(s.stage).name}${s.name !== name ? `（${s.note ? `${s.note}，` : ''}${s.name}）` : ''}`), ''] : []),
      '## 介紹', '', a.bio || '目前沒有找到可靠的介紹資料。', '',
      ...(a.sources?.length ? [`資料來源：${a.sources.join(' ')}`, ''] : []),
      ...(picks.length ? ['## 推薦曲目', '', ...picks.flatMap(([k, pk]) => [`- ${PICK[k]}：[${mdEsc(pk.title)}](${pickURL(k, a.embeds[k])})——${pk.why}（來源：${(pk.sources || []).join(' ')}）`]), ''] : []),
      ...(Object.keys(a.links || {}).length ? ['## 串流平台', '', ...Object.entries(a.links).map(([k, u]) => `- ${PLAT[k] || k}：${u}`), ''] : []),
      `排團工具：${base}`,
    ].join('\n');
    fs.writeFileSync(path.join(site, p, 'index.md'), mdPage);
    pages.push({ path: p });
  }

  /* ---------- make your own with Claude ---------- */
  {
    const p = 'claude/';
    const prompt = claudePrompt();
    const promptEn = claudePromptEn();
    const title = `用 Claude 做你自己的排團工具｜${ev.name}`;
    const description = `${ev.name}排團工具的做法公開：一段可以直接貼給 Claude 的提示、檢查和產生網站的公開程式，以及時間表與藝人資料的 JSON。Make your own festival planner with Claude.`;
    const en = (html) => `<p class="pg-en-text" lang="en">${html}</p>`;
    const files = [
      ...claudeFiles(),
      [`${base}data/schedule.json`, 'data/schedule.json', '這個活動的時間表：一筆一場演出。', "This festival's timetable: one entry per show."],
      [`${base}data/artists.json`, 'data/artists.json', '這個活動的藝人：簡介、來源、平台連結與試聽 ID。', "This festival's artists: intro, sources, platform links and player IDs."],
      [`${repo}/blob/main/events/${ev.slug}/CLAUDE.md`, '這個活動的 CLAUDE.md', '資料怎麼轉、簡介和連結怎麼查證。', 'How the data was converted and checked.'],
    ];
    const features = CLAUDE_FEATURES;
    const body = `<p class="pg-kicker">${esc(ev.name)} 排團工具 <span lang="en">· Festival planner</span></p>
<h1>用 Claude 做你自己的排團工具</h1>
<p class="pg-en-h1" lang="en">Make your own festival planner with Claude</p>
<p>這個排團工具的程式和資料都公開。想幫別的音樂祭做一份，最快的方法是把下面這段提示貼給 Claude，再附上那個音樂祭的官方時間表圖片。</p>
${en('This planner&#39;s code and data are open. The quickest way to make one for another festival: paste the prompt below into Claude and attach that festival&#39;s official timetable image.')}
<section><h2>貼給 Claude 的提示 <span lang="en">· Prompt</span></h2>
<pre id="prompt" class="pg-prompt">${esc(prompt)}</pre>
<pre id="promptEn" class="pg-prompt" lang="en">${esc(promptEn)}</pre>
<p class="pg-note">${PROMPT_NOTE[0]}想要自己的網址、沒有網路也能開，做法在 <a href="${GUIDE_PAGE}">${GUIDE_PAGE.replace('https://', '')}</a>。</p>
${en(`${PROMPT_NOTE[1]} For an address of your own that also opens without a connection, see <a href="${GUIDE_PAGE}">${GUIDE_PAGE.replace('https://', '')}</a>.`)}</section>
<section><h2>會用到的檔案 <span lang="en">· Files</span></h2><ul class="pg-files">
${files.map(([u, label, zh, e]) => `<li><a href="${esc(u)}">${esc(label)}</a><span>${esc(zh)}</span><span lang="en">${esc(e)}</span></li>`).join('\n')}
</ul></section>
<section><h2>規則 <span lang="en">· Rules</span></h2><ul class="pg-feats">
${CLAUDE_RULES.map(([zh, e]) => `<li><span>${esc(zh)}</span><span lang="en">${esc(e)}</span></li>`).join('\n')}
</ul></section>
<section><h2>做出來會有什麼 <span lang="en">· What you get</span></h2><ul class="pg-feats">
${features.map(([zh, e]) => `<li><span>${esc(zh)}</span><span lang="en">${esc(e)}</span></li>`).join('\n')}
</ul></section>
<script>
for (const [id, label, done] of [['prompt', '複製', '已複製'], ['promptEn', 'Copy', 'Copied']]) {
  const pre = document.getElementById(id);
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'pg-copy'; b.textContent = label;
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(pre.textContent); b.textContent = done; }
    catch (e) { const r = document.createRange(); r.selectNodeContents(pre); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); }
  });
  pre.after(b);
}
</script>`;
    const graph = [webPage(p, title, description, { about: { '@type': 'SoftwareSourceCode', name: 'festival-planner', codeRepository: repo, programmingLanguage: 'JavaScript' } })];
    fs.mkdirSync(path.join(site, p), { recursive: true });
    fs.writeFileSync(path.join(site, p, 'index.html'), shell({ p, title, description, graph, body, up: '../' }));
    fs.writeFileSync(path.join(site, p, 'index.md'), [
      '# 用 Claude 做你自己的排團工具 · Make your own festival planner with Claude', '',
      `${ev.name}排團工具的程式和資料都公開。把下面這段提示貼給 Claude，附上你要做的音樂祭的官方時間表圖片。`, '',
      'This planner\'s code and data are open. Paste the prompt below into Claude with the official timetable image of the festival you want.', '',
      '## 提示 · Prompt', '',
      '```', prompt, '```', '',
      '```', promptEn, '```', '',
      '## 會用到的檔案 · Files', '',
      ...files.map(([u, label, zh, e]) => `- ${label}：${u} —— ${zh} / ${e}`), '',
      '## 規則 · Rules', '',
      ...CLAUDE_RULES.map(([zh, e]) => `- ${zh} / ${e}`), '',
      '## 做出來會有什麼 · What you get', '',
      ...features.map(([zh, e]) => `- ${zh} / ${e}`), '',
      sourceLine,
    ].join('\n'));
    pages.push({ path: p });
  }

  /* ---------- public data, sitemap, header rules ---------- */
  fs.mkdirSync(path.join(site, 'data'), { recursive: true });
  fs.writeFileSync(path.join(site, 'data', 'schedule.json'), JSON.stringify(schedule, null, 1) + '\n');
  const pub = Object.fromEntries(Object.entries(artists).map(([n, { picks, ...a }]) => [n, a]));
  fs.writeFileSync(path.join(site, 'data', 'artists.json'), JSON.stringify(pub, null, 1) + '\n');
  fs.writeFileSync(path.join(site, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((pg) => `  <url><loc>${base + pg.path}</loc><lastmod>${ev.dataDate}</lastmod></url>`).join('\n')}
</urlset>
`);
  return { appHead, appTitle, appDesc, staticBlock, pages: pages.map((pg) => pg.path), dataLine: sourceLine };
}
