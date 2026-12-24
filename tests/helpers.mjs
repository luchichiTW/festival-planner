// Test helpers shared by several test files (not a test file itself: npm test runs tests/*.test.mjs).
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
  if (e.guides) e.guides.lessons = e.guides.lessons.filter((g) => guideName(g.name, names)); // some acts are only in the sample layout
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
