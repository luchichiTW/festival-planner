// Test helpers shared by several test files (not a test file itself: npm test runs tests/*.test.mjs).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { guideName } from '../scripts/lib/guides.mjs';
import { loadEvent } from '../scripts/validate.mjs';

// No event is waiting for its announcement right now: tests turn megaport2027 back into one, under any slug.
export function tbaEvent(slug = 'megaport2027') {
  const e = loadEvent('megaport2027');
  const { status, tryout, subtitle, subtitleEn, dataDate, sourceNote, sourceNoteEn, rules, languages, ogImage, ...rest } = e.event;
  e.slug = slug;
  e.event = { ...rest, slug, status: 'tba', notice: '待官方資訊公布', noticeEn: 'Waiting for the official announcement.', ticketNote: '待官方資訊公布・每年更新', urls: { ...rest.urls, site: `https://chiparashi.tw/${slug}/` } };
  e.lineup = [];
  e.tryout = [];
  e.artists = {};
  return e;
}

// Some of the event's guides, and the same ones in the other languages.
export function keepGuides(e, keep) {
  e.guides.lessons = e.guides.lessons.filter(keep);
  const ids = new Set(e.guides.lessons.map((g) => g.id));
  e.guidesIn = Object.fromEntries(Object.entries(e.guidesIn || {}).map(([lang, words]) => [lang, Object.fromEntries(Object.entries(words || {}).filter(([id]) => ids.has(id)))]));
}

// An event that shows its lineup as one page (event.json "status": "lineup" without "tryout"), with a past event to try:
// megaport2027 as it was before its sample layout.
export function lineupEvent() {
  const e = loadEvent('megaport2027');
  const { tryout, ...event } = e.event;
  const { embeds, ...features } = event.features;
  e.event = { ...event, features, demo: 'vagabond2026' };
  e.tryout = [];
  const names = new Set(e.lineup.map((a) => a.name));
  e.artists = Object.fromEntries(Object.entries(e.artists).filter(([n]) => names.has(n)));
  if (e.guides) keepGuides(e, (g) => guideName(g.name, names)); // some acts are only in the sample layout
  return e;
}

// Once the timetable is out, data/lineup.json stays: the planner turns each act marked 想看 into its sets.
export function plannerWithLineup(slug = 'wantexample') {
  const e = loadEvent('megaport2026');
  e.slug = slug;
  e.event = { ...e.event, slug, urls: { ...e.event.urls, site: `https://chiparashi.tw/${slug}/` } };
  const pick = (name) => e.schedule.find((s) => s.name === name);
  const tagged = e.schedule.find((s) => / \[JP\]$/.test(s.name));
  e.lineup = [
    { name: pick('滅火器').name, en: 'Fire EX.', page: 'https://megaportfest.com/portfolio-item/fire-ex/', links: {} },
    { name: tagged.name.replace(/ \[JP\]$/, ''), page: 'https://megaportfest.com/portfolio-item/tagged/', links: {} },
    { name: '寫法不一樣的團', page: 'https://megaportfest.com/portfolio-item/linked/', links: {} },
  ];
  const linked = e.schedule.find((s) => s !== pick('滅火器') && s !== tagged);
  e.schedule = e.schedule.map((s) => (s === linked ? { ...s, lineup: 'linked' } : s));
  return { e, ids: { fire: pick('滅火器').id, tagged: tagged.id, linked: linked.id } };
}

// A plain one-colour PNG of the given size: the map viewer's tests need pictures, and the festivals' own are not kept here.
export function testPNG(w, h, [r, g, b] = [240, 238, 230]) {
  const crc = (buf) => zlib.crc32(buf);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) row.set([r, g, b], 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

// vagabond2026 as if the pictures behind the map button were our own: files in `dir`, a hotspot per stage.
export function ownPictures(dir, slug = 'vagabond2026') {
  const e = loadEvent(slug);
  const file = (name, w, h) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), testPNG(w, h));
    return path.relative(e.dir, path.join(dir, name));
  };
  const rights = '測試用的圖，自己產生的';
  const ids = e.event.stages.map((s) => s.id);
  e.venue = {
    ...e.venue,
    map: { ...e.venue.map, regions: Object.fromEntries(ids.map((id, i) => [id, { x: 4 + i * 13, y: 10, w: 10, h: 14 }])) },
    images: [
      { label: '場地圖', en: 'Venue map', src: file('test_map.png', 1400, 990), rights, map: true },
      { label: 'DAY 1', en: 'DAY 1', src: file('test_day_1.png', 900, 1270), rights },
      { label: 'DAY 2', en: 'DAY 2', src: file('test_day_2.png', 900, 1270), rights },
    ],
  };
  return e;
}
