#!/usr/bin/env node
// Brings a "status": "lineup" event's data/lineup.json up to date with the festival's own lineup page.
//   node scripts/lineup.mjs <slug>           → prints what changed (nothing is written)
//   node scripts/lineup.mjs <slug> --write   → also writes data/lineup.json and moves event.json dataDate to today
// lineup.json keeps the festival's order; each act's "added" is the day it first showed there (a new act: today).
// The lineup page is event.json urls.lineup (a WordPress page: one link per act). Each act's own page on that site
// gives its English name and the links the festival lists for it (Facebook, Instagram, YouTube, X, official site).
// Intros are not copied from anywhere: data/artists.json is written by hand, in our own words, from each act's own
// website or the music media the event's rules allow (see the event's CLAUDE.md). With a sample layout (event.json
// "tryout") --write also gives each new act a place in data/tryout.json; places already there never move. The last line printed is a JSON summary, for scripts that run this every day.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, loadEvent, validate, lineupId, tryoutTimes, splitArtists } from './validate.mjs';
import { seqFor } from './lib/codes.mjs';
import { strip, unescapeHtml } from './lib/html.mjs';
import { writeCodes } from './codes.mjs';

const UA = 'chiparashi-festival-planner/1.0 (+https://chiparashi.tw/)';
const LABELS = { FACEBOOK: 'facebook', INSTAGRAM: 'instagram', YOUTUBE: 'youtube', X: 'x', TWITTER: 'x', OFFICIAL: 'official' };
const unesc = (s) => unescapeHtml(s.replace(/&#8217;/g, "'")); // the site's curly apostrophe, typed straight here
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The acts on the lineup page, in its order: the masonry grid's links (Enfold theme), each with the act's name.
export function parseLineup(html, base) {
  const host = new URL(base).hostname;
  const acts = [];
  for (const m of html.matchAll(/<a\s+href="([^"]+)"[^>]*class='[^']*av-masonry-entry[^']*'[^>]*title="([^"]*)"/g)) {
    const page = unesc(m[1]);
    if (new URL(page, base).hostname !== host) continue;
    acts.push({ name: unesc(m[2]).trim(), page: new URL(page, base).href });
  }
  return acts;
}

const titleOf = (html) => unesc(/<title>([^<]*)<\/title>/.exec(html)?.[1] || '').trim();

// One act's page: the page title (its name in that language) and the labelled link buttons in the page body.
// site: the festival's own name at the end of every page title, taken off also when no " - " stands before it.
export function parseAct(html, site = '') {
  const full = titleOf(html);
  const title = (site && full.endsWith(` ${site}`) ? full.slice(0, -site.length).replace(/ - $/, '') : full.split(' - ')[0]).trim();
  const start = html.indexOf("<div class='post-entry post-entry-type-page");
  const end = html.indexOf("id='footer'");
  const body = start >= 0 ? html.slice(start, end > start ? end : undefined) : '';
  const links = {};
  for (const m of body.matchAll(/<a href=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/a>/g)) {
    const label = unesc(strip(m[2])).trim().toUpperCase();
    const k = LABELS[label];
    if (k && !links[k]) links[k] = unesc(m[1]);
  }
  return { title, links };
}

async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'zh-TW' }, redirect: 'follow' });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.text();
}
// A link the festival wrote as http://: use https when the site answers there, otherwise leave it out (and say so).
async function httpsOf(u, notes, who) {
  if (/^https:\/\//.test(u)) return u;
  const s = u.replace(/^http:\/\//, 'https://');
  try {
    const r = await fetch(s, { method: 'HEAD', headers: { 'User-Agent': UA }, redirect: 'follow' });
    if (r.ok) { notes.push(`${who}：${u} 改用 ${s}`); return s; }
  } catch { /* falls through */ }
  notes.push(`${who}：${u} 沒有 https，先不放`);
  return null;
}
// The English version of a WordPress (WPML) page lives under /en/.
const enPage = (page) => { const u = new URL(page); u.pathname = `/en${u.pathname}`; return u.href; };

export async function fetchLineup(ev, { delay = 300 } = {}) {
  const listPage = await get(ev.urls.lineup);
  const list = parseLineup(listPage, ev.urls.lineup);
  const site = / - ([^-]+)$/.exec(titleOf(listPage))?.[1] || '';
  if (!list.length) throw new Error(`${ev.urls.lineup} 找不到任何藝人（官網改版了？parseLineup 要跟著改）`);
  const notes = [];
  const acts = [];
  for (const a of list) {
    await sleep(delay);
    const zh = parseAct(await get(a.page), site);
    await sleep(delay);
    let en = '';
    try { en = parseAct(await get(enPage(a.page)), site).title; } catch (e) { notes.push(`${a.name}：英文頁讀不到（${e.message}）`); }
    const links = {};
    for (const [k, u] of Object.entries(zh.links)) { const s = await httpsOf(u, notes, a.name); if (s) links[k] = s; }
    acts.push({ name: a.name, ...(en && en !== a.name ? { en } : {}), page: a.page, links });
  }
  return { acts, notes };
}

// Each act keeps the day it first showed on the festival's lineup page ("added": the lineup page lists the newest
// first), found by its page (lineupId), so a new spelling of its name keeps it; a new act gets `day`.
export function withAdded(before, after, day) {
  const was = new Map(before.map((a) => [lineupId(a.page), a.added]));
  return after.map((a) => ({ ...a, added: was.get(lineupId(a.page)) || day }));
}

// What changed between the lineup we have and the festival's: acts added, gone, or with a new English name or links.
export function diffLineup(before, after) {
  const was = new Map(before.map((a) => [a.name, a]));
  const now = new Map(after.map((a) => [a.name, a]));
  const added = after.filter((a) => !was.has(a.name)).map((a) => a.name);
  const removed = before.filter((a) => !now.has(a.name)).map((a) => a.name);
  const changed = after.filter((a) => was.has(a.name) && JSON.stringify(was.get(a.name)) !== JSON.stringify(a)).map((a) => a.name);
  const reordered = !added.length && !removed.length && before.map((a) => a.name).join('\n') !== after.map((a) => a.name).join('\n');
  return { added, removed, changed, reordered, same: !added.length && !removed.length && !changed.length && !reordered };
}

// The sample layout after the lineup changed. Rows already there keep their id, seq and place, so nobody's picks move.
// - A new act that is already there from the festival's social pages (the same name, or one inside the other: 薄暮 and
//   薄暮 EVENFALL) gets linked: its links and spelling now come from lineup.json. renames: what artists.json has to call it.
// - Any other new act goes to the shortest column (day × stage): last, or into the first free slot when the times come
//   from another year (slots: that column's times, validate.mjs tryoutTimes).
// - A row whose acts all left the lineup page goes too (removed).
const fold = (s) => String(s || '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
const sameAct = (a, b) => {
  const [x, y] = [fold(a), fold(b)].sort((p, q) => p.length - q.length);
  return !!x && (x === y || (y.includes(x) && x.length >= (/^[a-z0-9]+$/.test(x) ? 4 : 2)));
};
const performersOf = (name) => splitArtists(name).flatMap((n) => n.split(/\s+presents\s+/i));
// codes: data/codes.json. An act that comes back gets its old number, a new one a number nobody ever had.
export function syncTryout(rows, acts, { days, stages }, slots, codes = null) {
  const live = new Set(acts.map((a) => lineupId(a.page)));
  const out = rows.map((r) => {
    const { lineup, ...rest } = r;
    const ids = [].concat(lineup ?? []).filter((id) => live.has(id));
    return { ...rest, ...(ids.length ? { lineup: Array.isArray(lineup) ? ids : ids[0] } : {}) };
  });
  const linked = new Set(out.flatMap((r) => r.lineup ?? []));
  const news = { linked: [], placed: [], removed: [], renames: [] };
  for (const a of acts) {
    const id = lineupId(a.page);
    if (linked.has(id)) continue;
    linked.add(id);
    const row = out.find((r) => r.name && !r.lineup && sameAct(r.name, a.name) && performersOf(r.name).length === 1)
      || out.find((r) => r.name && performersOf(r.name).length > 1 && performersOf(r.name).some((n) => sameAct(n, a.name)));
    if (row) {
      const was = performersOf(row.name).find((n) => sameAct(n, a.name));
      if (was !== a.name) news.renames.push([was, a.name]);
      news.linked.push(`${row.name} → ${a.name}`);
      if (performersOf(row.name).length === 1) { delete row.name; delete row.en; row.lineup = id; }
      else { row.name = row.name.replace(was, a.name); row.lineup = [].concat(row.lineup ?? [], id); }
      continue;
    }
    const latin = id.normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const taken = (x) => out.some((r) => r.id === `act-${x}`);
    const own = latin && !taken(latin) ? `act-${latin}` : '';
    const seq = seqFor(codes, own, out.map((r) => r.seq));
    const count = (day, stage) => out.filter((r) => r.day === day && r.stage === stage);
    const free = (day, stage) => { const used = new Set(count(day, stage).map((r) => r.n)); return slots(day, stage).map((_, i) => i + 1).find((n) => !used.has(n)); };
    const spot = days.flatMap((_, d) => stages.map((s) => ({ day: d + 1, stage: s.id })))
      .filter((p) => !slots || free(p.day, p.stage))
      .sort((p, q) => count(p.day, p.stage).length - count(q.day, q.stage).length)[0];
    if (!spot) throw new Error(`示範排法沒有空的時段放「${a.name}」：在 event.json 的 tryout.stages 加一個舞台`);
    out.push({ id: own || `act-a${seq}`, seq, ...spot, n: slots ? free(spot.day, spot.stage) : Math.max(0, ...count(spot.day, spot.stage).map((r) => r.n)) + 1, lineup: id });
    news.placed.push(a.name);
  }
  const gone = out.filter((r) => !r.name && !r.lineup);
  news.removed = gone.map((r) => r.id);
  return { rows: out.filter((r) => !gone.includes(r)), ...news };
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

async function main() {
  const args = process.argv.slice(2);
  const slug = args.find((a) => !a.startsWith('--'));
  if (!slug) { console.error('用法：node scripts/lineup.mjs <活動代號> [--write]'); process.exit(2); }
  const loaded = loadEvent(slug);
  if (loaded.event.status !== 'lineup') { console.error(`${slug} 不是 "status": "lineup" 的活動`); process.exit(2); }
  const fetched = await fetchLineup(loaded.event);
  const { notes } = fetched;
  const acts = withAdded(loaded.lineup, fetched.acts, today());
  const d = diffLineup(loaded.lineup, acts);
  // Every new act gets an intro if one can be found: its own site first, then the sites in rules.bioOfficial
  // and rules.bioMedia (the order is in .claude/skills/stream-preview).
  const { bioOfficial = [], bioMedia = [] } = loaded.event.rules || {};
  const needIntro = bioOfficial.length + bioMedia.length ? d.added : d.added.filter((n) => acts.find((a) => a.name === n)?.links.official);
  if (d.same) console.log('官網陣容沒有變動');
  else {
    if (d.added.length) console.log(`新增 ${d.added.length} 組：${d.added.join('、')}`);
    if (d.removed.length) console.log(`官網上不見了 ${d.removed.length} 組：${d.removed.join('、')}`);
    if (d.changed.length) console.log(`英文名或連結改了：${d.changed.join('、')}`);
    if (d.reordered) console.log('順序改了');
    if (needIntro.length) console.log(`要寫簡介的新藝人（先看官方網站${bioOfficial.length ? '，再看活動官網這一組的頁面和得獎名單' : ''}${bioMedia.length ? '，最後看媒體' : ''}）：${needIntro.join('、')}`);
  }
  notes.forEach((m) => console.log(`  · ${m}`));
  if (!d.same && args.includes('--write')) {
    const dir = path.join(ROOT, 'events', slug);
    fs.writeFileSync(path.join(dir, 'data', 'lineup.json'), `[\n${acts.map((a) => `  ${JSON.stringify(a)}`).join(',\n')}\n]\n`);
    const evFile = path.join(dir, 'event.json');
    const ev = JSON.parse(fs.readFileSync(evFile, 'utf8'));
    ev.dataDate = today();
    fs.writeFileSync(evFile, `${JSON.stringify(ev, null, 2)}\n`);
    if (ev.tryout) {
      const t = syncTryout(loaded.tryout, acts, ev.tryout, tryoutTimes(ev.tryout)?.slots, loaded.codes);
      fs.writeFileSync(path.join(dir, 'data', 'tryout.json'), `[\n${t.rows.map((r) => `  ${JSON.stringify(r)}`).join(',\n')}\n]\n`);
      if (t.placed.length) console.log(`示範排法排進 ${t.placed.length} 組：${t.placed.join('、')}`);
      if (t.linked.length) console.log(`示範排法本來就有、現在官網也有了（看一下對不對）：${t.linked.join('、')}`);
      if (t.removed.length) console.log(`示範排法拿掉：${t.removed.join('、')}`);
      if (t.renames.length) {
        const file = path.join(dir, 'data', 'artists.json');
        const names = new Map(t.renames);
        const artists = Object.fromEntries(Object.entries(loaded.artists).map(([n, a]) => [names.get(n) || n, a]));
        fs.writeFileSync(file, `${JSON.stringify(artists, null, 2)}\n`);
        console.log(`artists.json 改用官網的寫法：${t.renames.map(([a, b]) => `${a} → ${b}`).join('、')}`);
      }
    }
    writeCodes(slug);
    const report = validate(loadEvent(slug));
    report.errors.forEach((m) => console.log(`  ✗ ${m}`));
    report.warnings.forEach((m) => console.log(`  ! ${m}`));
    console.log(`已寫入 data/lineup.json（${acts.length} 組），dataDate ${ev.dataDate}`);
  }
  console.log(JSON.stringify({ slug, acts: acts.length, ...d, needIntro, written: !d.same && args.includes('--write') }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`✗ ${e.message}`); process.exit(1); });
}
