#!/usr/bin/env node
// Makes a planner for any festival from one file, timetable.json (README 「自己做一個」). The AI reads the picture; the
// checks and the page come from here, so every planner runs the same code. Nothing is built until everything holds.
//   node scripts/new-event.mjs timetable.json               → checks the first reading, prints the text for the second
//   node scripts/new-event.mjs timetable.json second.json   → compares the two, then events/<slug>/, dist/, dist-artifact/
//   node scripts/new-event.mjs timetable.json --one-read    → read once only: builds, and says so
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, loadEvent, toMin } from './validate.mjs';
import { build } from './build.mjs';
import { writeCodes } from './codes.mjs';
import { seqFor } from './lib/codes.mjs';
import { checkTimetable, compareReadings, same, secondReading } from './lib/timetable.mjs';

const LOOK = 'megaport2027'; // the event whose colours and event.css a new one starts from
// One per stage, [dark, light], told apart side by side.
const COLORS = [
  ['#8DB63C', '#7AA22F'], ['#9B7BB5', '#8A68A6'], ['#E0348A', '#CC2A7A'], ['#3A9ED4', '#2B8BC0'],
  ['#E8736A', '#D9604F'], ['#F0A820', '#D08C0C'], ['#4A62A8', '#3E5596'], ['#2A9E52', '#218A45'],
  ['#B8855A', '#A0714A'], ['#E03030', '#C92525'], ['#2FA8A0', '#1F8C85'], ['#C06BD6', '#A552BC'],
  ['#7C8794', '#66717E'], ['#D4B21F', '#B3940F'], ['#5B7FE0', '#466ACB'], ['#E88F3A', '#CF7620'],
];
const ICONS = { svg: 'assets/icon.svg', png: { 180: 'assets/icon-180.png', 192: 'assets/icon-192.png', 512: 'assets/icon-512.png' } };

const wide = (s) => [...s].reduce((n, c) => n + (c.codePointAt(0) > 0x2e7f ? 2 : 1), 0); // a Chinese character is as wide as two letters
const clock = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const write = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 1)}\n`);

function eventJson(d, shows) {
  const look = JSON.parse(fs.readFileSync(path.join(ROOT, 'events', LOOK, 'event.json'), 'utf8'));
  const year = /\s*(20\d\d)$/.exec(d.name)?.[1] || '';
  const shortName = year ? d.name.replace(/\s*20\d\d$/, '') || d.name : d.name;
  // 5.1–2 when it is one month, 4.30–5.1 across two, 5.1 for one day.
  const [a, b] = [d.dates[0], d.dates.at(-1)].map((x) => x.split('-').slice(1).map(Number));
  const when = `${a[0]}.${a[1]}${d.dates.length === 1 ? '' : a[0] === b[0] ? `–${b[1]}` : `–${b[0]}.${b[1]}`}`;
  const guessed = shows.filter((s) => s.end_written === false).length;
  return {
    slug: d.slug, name: d.name, shortName, nameEn: d.name, lang: 'zh-Hant-TW', languages: ['zh', 'en'],
    timezone: d.timezone || 'Asia/Taipei', dataDate: new Date().toISOString().slice(0, 10),
    subtitle: `${when} ${d.place || ''}`.trim(), subtitleEn: `${when} ${d.place || ''}`.trim(),
    sourceNote: `時間表由 AI 讀官方公布的圖片整理，可能有讀錯的地方，請以主辦方公告為準。${guessed ? `圖上沒寫結束時間的 ${guessed} 場，結束時間是估的。` : ''}`,
    sourceNoteEn: `Timetable read by AI from the official pictures; it may contain mistakes, and the organizer's announcements come first.${guessed ? ` ${guessed} end times were not on the pictures and are estimates.` : ''}`,
    wordmark: { text: shortName, sub: shortName === d.name ? '' : year },
    features: { simple: true },
    days: d.dates.map((date, i) => {
      const list = shows.filter((s) => s.day === i + 1);
      const from = list.length ? Math.min(...list.map((s) => toMin(s.start))) : 12 * 60;
      const to = list.length ? Math.max(...list.map((s) => toMin(s.end))) : 22 * 60;
      return { label: `DAY ${i + 1}`, date, start: clock(Math.floor(from / 60) * 60), end: clock(Math.min(1439, Math.ceil(to / 60) * 60)) };
    }),
    stages: d.stages.map((name, i) => ({ id: `S${i + 1}`, name, en: name, color: { dark: COLORS[i][0], light: COLORS[i][1] } })),
    theme: look.theme, css: 'assets/event.css', icons: { ...ICONS, themeColor: look.icons.themeColor },
    urls: { ...(d.site ? { site: d.site } : {}), repo: look.urls.repo },
  };
}

// A set keeps its id while its day and name stay, and its number for good: picks and backup links survive a new time.
function scheduleJson(d, shows, codes) {
  const times = {};
  const numbers = [];
  return shows.map((s) => {
    const base = `d${s.day}-${crypto.createHash('sha256').update(same(s.name)).digest('hex').slice(0, 8)}`;
    times[base] = (times[base] || 0) + 1;
    const id = times[base] > 1 ? `${base}-${times[base]}` : base;
    const seq = seqFor(codes, id, numbers);
    numbers.push(seq);
    return { id, seq, day: s.day, stage: `S${d.stages.indexOf(s.stage) + 1}`, start: s.start, end: s.end, name: s.name, en: '', note: '' };
  });
}

// Writes events/<slug>/ and builds it. A new event that cannot be built leaves nothing behind.
export function makeEvent(d, shows) {
  const dir = path.join(ROOT, 'events', d.slug);
  const known = fs.existsSync(dir);
  if (known && !fs.existsSync(path.join(dir, 'timetable.json'))) throw new Error(`events/${d.slug}/ 已經有了，換一個 slug`);
  try {
    for (const f of ['data', 'assets']) fs.mkdirSync(path.join(dir, f), { recursive: true });
    write(path.join(dir, 'event.json'), eventJson(d, shows));
    write(path.join(dir, 'data', 'schedule.json'), scheduleJson(d, shows, known ? loadEvent(d.slug).codes : null));
    write(path.join(dir, 'data', 'artists.json'), {});
    write(path.join(dir, 'timetable.json'), d);
    // The festival's name in the text colour (the gradient belongs to the event the look comes from), on two smaller
    // lines when it is too long for a phone.
    const css = fs.readFileSync(path.join(ROOT, 'events', LOOK, 'assets', 'event.css'), 'utf8');
    fs.writeFileSync(path.join(dir, 'assets', 'event.css'), `${css}\n/* scripts/new-event.mjs */\n.wordmark { background: none; -webkit-text-fill-color: currentColor; color: var(--fg); }
@media (max-width: 500px) { .top .top-sub { height: 0; overflow: hidden; } .wordmark { flex: 0 1 auto; min-width: 0; white-space: normal; text-wrap: balance; }${wide(d.name) > 16 ? ' .wordmark, .wordmark small { font-size: 17px; }' : ''} }\n`);
    for (const f of [ICONS.svg, ...Object.values(ICONS.png)]) fs.copyFileSync(path.join(ROOT, 'scripts', 'starter', path.basename(f)), path.join(dir, f));
    writeCodes(d.slug);
    return build(d.slug);
  } catch (e) {
    if (!known) fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

function main() {
  const args = process.argv.slice(2);
  const [file, second] = args.filter((a) => !a.startsWith('--'));
  const once = args.includes('--one-read');
  if (!file) { console.error('用法：node scripts/new-event.mjs timetable.json [second.json 或 --one-read]，做法見 README 的「自己做一個」'); process.exit(2); }
  const read = (f) => {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.error(`讀不到 ${f}：${e.message}`); return process.exit(1); }
  };
  const list = (rows) => rows.map((m) => `- ${m}`).join('\n');
  const stop = (why, how) => { console.error(`還沒有產生網站：${why}\n\n${how}`); process.exit(1); };

  const d = read(file);
  const { errors, ask, shows } = checkTimetable(d);
  if (!errors.length && !once && !second) {
    stop('第一次讀的檢查過了，還要第二次。', `第二次一定要由沒看過第一次結果的 AI 讀。開一個新的子代理（subagent），只給它下面這段，不要說第一次讀到什麼。
不能開子代理時，請使用者開一個新對話，附上同樣的圖、貼上下面這段，再把回覆貼回來，存成 second.json。不要自己抄一份。
使用者不想再讀一次，才用 --one-read。

---
${secondReading(d)}
---

讀完跑：node scripts/new-event.mjs ${file} second.json`);
  }
  const differ = !once && second ? compareReadings(shows, read(second)) : [];
  if (!errors.length && differ.length > Math.max(5, shows.length / 10)) {
    stop(`兩次讀的有 ${differ.length} 格不一樣，圖可能太小或太糊。`, `${list(differ)}

不要一格一格猜，也不要一直重讀。先問使用者有沒有更大、更清楚的圖，或官方公布的演出者文字名單；有了再重讀。都沒有，就把上面這些格子列給使用者，請他看著原圖告訴你。`);
  }
  errors.push(...differ);
  if (errors.length) {
    stop(`有 ${errors.length} 個地方不對。`, `${list(errors)}

用 scripts/crop.py 只放大那一格，再看一次圖，把看錯的那一份改對，再跑一次。看完還是不確定，就把圖和那一格給使用者看、問他，不要為了通過直接改成一樣。`);
  }
  if (once) ask.unshift('時間表只讀過一次，沒有第二個 AI 核對，請對照官方的圖把每一格看過');
  try {
    const r = makeEvent(d, shows);
    console.log(`做好了，共 ${shows.length} 場。
網站（可以離線）：${path.relative(ROOT, r.site)}/
單一檔案（給 Claude 做成 artifact）：${path.relative(ROOT, r.artifact)}

請把這幾點原樣告訴使用者：
${list([...ask, '活動前再對一次官方的時間表，有改就請你重做'])}`);
  } catch (e) {
    console.error(`還沒有產生網站：${e.message}`);
    (e.report?.errors || []).forEach((m) => console.error(`- ${m}`));
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
