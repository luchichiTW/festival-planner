// An event whose lineup is out but not its timetable (event.json "status": "lineup"): one page listing the acts in the
// festival's own order, readable without JavaScript, where a tap or a long press opens the artist card with the
// links the festival lists for that act. It becomes the full planner once the official timetable is out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT, loadEvent, validate, lineupId, lineupSets, lineupOrder, host } from '../scripts/validate.mjs';
import { buildEvent, buildSite, LINEUP_SEARCH_MIN } from '../scripts/build.mjs';
import { plannerWithLineup, lineupEvent } from './helpers.mjs';

const SLUG = 'megaport2027';
const HOST = 'https://chiparashi.tw';
const clone = (o) => JSON.parse(JSON.stringify(o));
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const slash = (iso) => iso.split('-').map(Number).join('/');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

test('a lineup event validates with its acts and no timetable', () => {
  const ev = lineupEvent();
  assert.equal(ev.event.status, 'lineup');
  assert.ok(ev.lineup.length > 0);
  assert.deepEqual(ev.schedule, []);
  assert.deepEqual(validate(ev).errors, []);
  const errs = (change) => { const c = clone(ev); change(c); return validate(c).errors; };
  assert.ok(errs((c) => { c.lineup = []; }).some((e) => /lineup/.test(e)), 'at least one act');
  assert.ok(errs((c) => { c.lineup.push(clone(c.lineup[0])); }).some((e) => /重複/.test(e)), 'no act twice');
  assert.ok(errs((c) => { delete c.lineup[0].name; }).some((e) => /name/.test(e)));
  // When each act first showed on the festival's lineup page: the page lists the newest first.
  assert.ok(errs((c) => { delete c.lineup[0].added; }).some((e) => /added/.test(e)), 'when it was announced');
  assert.ok(errs((c) => { c.lineup[0].added = '2026/11/19'; }).some((e) => /added/.test(e)), 'a YYYY-MM-DD date');
  assert.ok(errs((c) => { c.lineup[0].added = '2099-01-01'; }).some((e) => /added/.test(e) && /dataDate/.test(e)), 'not after the data date');
  assert.ok(errs((c) => { c.lineup[1].links.official = 'http://example.com/'; }).some((e) => /https/.test(e)), 'links are https');
  assert.ok(errs((c) => { c.lineup[1].links.spotify = 'https://open.spotify.com/artist/x'; }).some((e) => /spotify/.test(e)), 'only the kinds of link the festival lists');
  assert.ok(errs((c) => { c.lineup[1].page = 'https://example.com/the-hu/'; }).some((e) => /page/.test(e)), 'page is the act on the festival site');
  assert.ok(errs((c) => { c.lineup[2].page = c.lineup[1].page; }).some((e) => /page/.test(e) && /重複/.test(e)), 'one page per act (its id for 想看)');
  // The card on top: a past event's real timetable to try, with that event's pictures of its board.
  assert.ok(errs((c) => { c.event.demo = 'nope'; }).some((e) => /demo/.test(e)), 'demo is an event in events/');
  assert.ok(errs((c) => { c.event.demo = 'megaport2027'; }).some((e) => /demo/.test(e)), 'demo is a planner, not another lineup page');
  assert.ok(errs((c) => { c.event.demo = 'megaport2026'; }).some((e) => /board-light\.webp|board-dark\.webp/.test(e)), 'demo needs the board pictures');
  assert.ok(errs((c) => { c.schedule = loadEvent('megaport2026').schedule.slice(0, 1); }).some((e) => /lineup/.test(e)), 'a timetable means it is not lineup any more');
  assert.ok(errs((c) => { delete c.event.dataDate; }).some((e) => /dataDate/.test(e)), 'as of when');
  // Safari's 加入主畫面 pictures: this page's own (its icon, name and address), five of each, the same rules as the planner.
  assert.ok(errs((c) => { c.event.iosInstallSteps[4] = '../vagabond2026/assets/a2hs/step5.webp'; }).some((e) => /iosInstallSteps/.test(e) && /不在這個活動的資料夾/.test(e)), 'not another event’s pictures');
  assert.ok(errs((c) => { c.event.iosInstallStepsBefore27[0] = '../vagabond2026/assets/a2hs/step1-ios26.webp'; }).some((e) => /iosInstallStepsBefore27/.test(e) && /不在這個活動的資料夾/.test(e)), 'nor before iOS 27');
  assert.ok(errs((c) => { c.event.iosInstallSteps = c.event.iosInstallSteps.slice(0, 4); }).some((e) => /iosInstallSteps 要是 5 張圖/.test(e)), 'five pictures');
  // Intros: own words, from the act's own website (the official link the festival lists), the first-hand sites in
  // rules.bioOfficial, or the media in rules.bioMedia.
  const withOfficial = ev.lineup.find((a) => a.links.official);
  const site = new URL(withOfficial.links.official).hostname;
  assert.ok(errs((c) => { c.artists[withOfficial.name] = { bio: '一句介紹。', sources: [] }; }).some((e) => /來源/.test(e)), 'an intro needs its source');
  assert.ok(errs((c) => { c.artists[withOfficial.name] = { bio: '一句介紹。', sources: ['https://en.wikipedia.org/wiki/X'] }; }).some((e) => /官方網站/.test(e)), 'and the source is the act’s own site');
  assert.deepEqual(errs((c) => { c.artists[withOfficial.name] = { bio: '一句介紹。', sources: [`https://${site}/profile/`] }; }), []);
  const noSite = ev.lineup.find((a) => !a.links.official);
  if (noSite) assert.ok(errs((c) => { c.artists[noSite.name] = { bio: '一句介紹。', sources: ['https://example.com/'] }; }).some((e) => /官方網站/.test(e)), 'no official site, no intro');
  const blow = 'https://blow.streetvoice.com/12345/';
  const cna = 'https://www.cna.com.tw/news/amov/1.aspx';
  const award = 'https://www.bamid.gov.tw/News_Content.aspx?n=1&s=2';
  // One first-hand page is enough (rules.bioOfficial: award lists, the festival's page of the act, its own profile);
  // media alone (rules.bioMedia) takes two different sites, because one article can be wrong.
  const from = (name, sources, rules = {}) => (c) => { Object.assign(c.event.rules, { bioOfficial: ['www.bamid.gov.tw'], bioMedia: ['blow.streetvoice.com', 'www.cna.com.tw'] }, rules); c.artists = { [name]: { bio: '一句介紹。', sources } }; };
  assert.ok(errs(from(noSite.name, [blow, cna], { bioMedia: [] })).some((e) => /官方網站/.test(e)), 'media only when the rules list it');
  assert.ok(errs(from(noSite.name, [award], { bioOfficial: [] })).some((e) => /官方網站/.test(e)), 'and so are the first-hand sites');
  assert.deepEqual(errs(from(noSite.name, [award])), [], 'an official list alone');
  assert.deepEqual(errs(from(noSite.name, [blow, cna])), [], 'two media');
  assert.ok(errs(from(noSite.name, [blow])).some((e) => /兩個不同/.test(e)), 'one medium is not enough');
  assert.ok(errs(from(noSite.name, [blow, 'https://blow.streetvoice.com/67890/'])).some((e) => /兩個不同/.test(e)), 'nor two articles of the same one');
  assert.deepEqual(errs(from(withOfficial.name, [`https://${site}/profile/`, blow])), [], 'its own site and one medium');
  assert.ok(errs(from(noSite.name, [award, 'https://en.wikipedia.org/wiki/X'])).some((e) => /blow\.streetvoice\.com/.test(e)), 'nothing else');
  assert.ok(errs((c) => { c.event.rules.bioOfficial = ['https://www.bamid.gov.tw/']; }).some((e) => /bioOfficial/.test(e)), 'host names only');
  assert.ok(errs((c) => { c.event.rules.bioMedia = ['https://blow.streetvoice.com/']; }).some((e) => /bioMedia/.test(e)), 'host names only');
  const stray = clone(ev);
  stray.artists.Nobody = { bio: '', sources: [] };
  assert.ok(validate(stray).warnings.some((w) => /Nobody/.test(w)), 'an intro for an act not in the lineup');
});

test('a lineup event builds one page: every act in the HTML in the festival’s order, offline like the planner, no single file', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-lineup-'));
  process.env.FP_BUILD = 'lineup-test';
  try { buildEvent(lineupEvent(), { out, artifactOut: out + '-art' }); } finally { delete process.env.FP_BUILD; }
  const site = path.join(out, SLUG);
  const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
  const { event: ev, lineup: official, artists } = lineupEvent();
  // The newest announcement first (lineupOrder, tested below).
  const lineup = lineupOrder(official);
  assert.ok(lineup[0].added >= lineup.at(-1).added);
  // Readable without JavaScript: the names are in the page itself, in order, with the English name where there is one.
  // (<wbr>: where a name may break, see the test after this one.)
  const tiles = [...html.matchAll(/<li class="lu-tile" data-i="(\d+)"><button type="button" class="lu-open"[^>]*><b>((?:[^<]|<wbr>)*)<\/b>(?:<i>([^<]*)<\/i>)?<\/button>(<button type="button" class="lu-want"[^>]*>[\s\S]*?<\/button>)<\/li>/g)];
  assert.deepEqual(tiles.map((m) => unesc(m[2].replace(/<wbr>/g, ''))), lineup.map((a) => a.name));
  assert.deepEqual(tiles.map((m) => (m[3] ? unesc(m[3]) : '')), lineup.map((a) => a.en || ''));
  // 想看: one button per act, shown by the script (without JavaScript there is nothing to mark), off to start with.
  for (const m of tiles) {
    assert.match(m[4], /aria-pressed="false"/);
    assert.match(m[4], / hidden[ >]/);
    assert.ok(m[4].includes(`aria-label="想看：${m[2].replace(/<wbr>/g, '')}"`), m[2]);
  }
  // The card on top says what the page becomes, in the page itself (readable without JavaScript), and links the
  // demo event's real timetable. The 想看 line sits right above the acts.
  const demo = /<section class="lu-demo"[\s\S]*?<\/section>/.exec(html)?.[0] || '';
  for (const line of ['時間表公布後可以這樣用', '看各舞台的時間表', '選想看的演出，撞場時抽籤', '加到主畫面，沒網路也能看', '已結束的活動，用當時公布的時間表']) assert.ok(demo.includes(line), line);
  const demoEv = loadEvent(ev.demo).event;
  assert.match(demo, new RegExp(`<a class="lu-demo-btn" id="luDemoBtn" href="/${ev.demo}/\\?try">用${demoEv.name}${/[A-Za-z0-9]$/.test(demoEv.name) ? " " : ""}試玩</a>`));
  for (const theme of ['light', 'dark']) {
    const img = new RegExp(`<img class="lu-shot-${theme}" src="demo-${theme}\\.webp" width="(\\d+)" height="(\\d+)" alt="${demoEv.name} 排團工具的時間表畫面"`).exec(demo);
    assert.ok(img, `${theme} picture`);
    const file = fs.readFileSync(path.join(site, `demo-${theme}.webp`));
    assert.equal(file.toString('latin1', 0, 4) + file.toString('latin1', 8, 12), 'RIFFWEBP', `${theme} picture is WebP`);
    assert.ok(file.length < 60 * 1024, `${theme} picture is small (${file.length} bytes)`);
    assert.ok(Number(img[2]) > Number(img[1]), 'a phone-shaped picture');
  }
  assert.ok(html.indexOf('class="lu-demo"') < html.indexOf('id="luGrid"'), 'the card comes before the acts');
  assert.match(html, /<p class="lu-intro" id="luIntro" hidden>先標想看的演出，時間表公布後會自動加進「我的」。<\/p>\s*<ul class="lu-grid"/);
  assert.doesNotMatch(html, /這裡會變成排團工具。<\/p>/, 'the card replaces the old line');
  assert.match(html, /<div class="lu-dock" id="luDock"><p class="lu-bar" id="luBar" role="status" hidden><\/p>/, 'the 想看 count sits at the bottom');
  assert.equal(html.includes('id="luSearch"'), lineup.length >= LINEUP_SEARCH_MIN, `search under it once the lineup is long (${lineup.length} acts)`);
  // Title and description: the lineup, how many acts, as of when.
  const title = unesc(/<title>([^<]*)<\/title>/.exec(html)[1]);
  assert.ok(title.includes(ev.name) && title.includes('陣容'), title);
  const desc = unesc(/<meta name="description" content="([^"]*)">/.exec(html)[1]);
  // Chinese beside Latin letters or digits gets a space: 大港開唱 2027 已公布.
  assert.ok(desc.startsWith(`${ev.name}${/[A-Za-z0-9]$/.test(ev.name) ? ' ' : ''}已公布 ${lineup.length} 組`), desc);
  assert.equal(unesc(/<meta property="og:description" content="([^"]*)">/.exec(html)[1]), desc, 'the link preview says the same');
  // A shared link shows event.json's ogImage: a wide picture, by its full address and under its own file name.
  const tags = Object.fromEntries([...html.matchAll(/<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  assert.equal(tags['og:image'], `${ev.urls.site}og-image.png`);
  const og = fs.readFileSync(path.join(site, 'og-image.png'));
  assert.equal(og.toString('latin1', 1, 4), 'PNG');
  assert.deepEqual([tags['og:image:width'], tags['og:image:height']], [String(og.readUInt32BE(16)), String(og.readUInt32BE(20))], 'its real size');
  assert.equal(og.readUInt32BE(16) / og.readUInt32BE(20), 1200 / 630, 'the shape link previews show');
  assert.ok(tags['og:image:alt'].includes(ev.name));
  assert.equal(tags['twitter:card'], 'summary_large_image');
  assert.ok(desc.includes(slash(ev.dataDate)), 'data date in the description');
  assert.ok(desc.includes(lineup[0].name), 'names the first acts');
  assert.match(html, new RegExp(`<link rel="canonical" href="${ev.urls.site}">`));
  assert.match(html, /<html lang="zh-Hant-TW"/);
  // Offline like the planner: the same service worker, its own cache, every file the page shows (the planner that
  // replaces the page later takes over the same sw.js and clears this cache). No event data until the dates are
  // official, nothing from other sites.
  assert.match(html, /\.register\('sw\.js'\)/);
  const sw = fs.readFileSync(path.join(site, 'sw.js'), 'utf8');
  assert.match(sw, /const VERSION = "lineup-test";/);
  assert.match(sw, /const CACHE = "fp-megaport2027-lineup-test";/);
  assert.match(sw, /const PREFIX = "fp-megaport2027-";/);
  const hashes = JSON.parse(/const FILES = (.*?);/.exec(sw)[1]);
  const files = Object.keys(hashes);
  // (Not the Markdown copy or the link-preview picture: the page never shows them. Not home/index.html and home/first/index.html, the same page at its Home Screen addresses:
  // the service worker answers it with './', tests/home-path.test.mjs.)
  const shown = fs.readdirSync(site, { recursive: true }).filter((f) => fs.statSync(path.join(site, f)).isFile() && !['index.html', 'index.md', 'og-image.png', 'sw.js', path.join('home', 'index.html'), path.join('home', 'first', 'index.html')].includes(f));
  assert.deepEqual(files.filter((f) => f !== './').sort(), shown.map((f) => f.split(path.sep).join('/')).sort(), 'every file of the page is cached');
  // Each with the hash of what was built; the page itself is told by its fp-build (Cloudflare changes the HTML).
  for (const f of files) assert.equal(hashes[f], f === './' ? null : crypto.createHash('sha256').update(fs.readFileSync(path.join(site, f))).digest('hex'), f);
  assert.match(html, /<meta name="fp-build" content="lineup-test">/);
  assert.ok(files.includes('./'));
  assert.doesNotMatch(html, /application\/ld\+json/, 'no structured data until the dates are official');
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href="https?:\/\/(?!chiparashi)|<img[^>]+src="https?:/, 'nothing loaded from other sites');
  assert.doesNotMatch(html, /wp-content/, 'no pictures from the festival site');
  assert.ok(html.includes('href="/privacy/"'), 'privacy page');
  assert.match(html, /<footer class="lu-foot">[\s\S]*<p id="luDisclaimer">這是非官方的排團工具。<\/p>[\s\S]*<\/footer>/, 'the footer says it is not the festival’s own');
  assert.match(html, /<footer class="lu-foot">[\s\S]*<a href="\/claude\/" data-i18n>用 Claude 做你自己的排團工具<\/a>[\s\S]*<\/footer>/, 'and how to make your own');
  assert.ok(html.includes(`id="lpCard"`), 'the artist card');
  // What the card needs: each act's links, and an intro in our own words where there is one.
  // Readable without JavaScript: after the acts, each act's intro in our own words (or a line saying there is none
  // yet), its sources, and the links the festival lists, in its order. The card shows this same copy (core/lineup.js
  // reads it from the page), so the page's data carries only what the list needs.
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '');
  const about = /<section class="lu-about" id="luAbout"[\s\S]*?<\/section>/.exec(text)?.[0] || '';
  assert.ok(html.indexOf('id="luGrid"') < html.indexOf('id="luAbout"') && html.indexOf('id="luAbout"') < html.indexOf('class="lu-foot"'), 'after the acts, before the footer');
  const entries = [...about.matchAll(/<article class="lu-act" data-i="(\d+)">([\s\S]*?)<\/article>/g)];
  assert.deepEqual(entries.map((m) => Number(m[1])), lineup.map((_, i) => i));
  lineup.forEach((a, i) => {
    const m = entries[i][2].replace(/<wbr>/g, '');
    assert.ok(m.includes(`<h3>${esc(a.name)}${a.en ? `<span lang="en">${esc(a.en)}</span>` : ''}</h3>`), `${a.name} name`);
    const bio = artists[a.name]?.bio;
    if (bio) {
      assert.ok(m.includes(`<p class="lu-bio" lang="zh-Hant">${esc(bio)}</p>`), `${a.name} intro`);
      const src = /<div class="lp-src"><span data-i18n>資料來源：<\/span>([\s\S]*?)<\/div>/.exec(m);
      assert.deepEqual([...(src?.[1] || '').matchAll(/href="([^"]*)"/g)].map((x) => unesc(x[1])), artists[a.name].sources, `${a.name} sources`);
      // Each link reads differently: a site's name alone when it is the only page from it; several pages of one
      // site show the site's name once, then 頁面 1, 頁面 2…
      const hosts = artists[a.name].sources.map(host);
      const label = (h, j) => (hosts.filter((x) => x === h).length === 1 ? h : `頁面 ${hosts.slice(0, j + 1).filter((x) => x === h).length}`);
      assert.deepEqual([...src[1].matchAll(/<a [^>]*>([\s\S]*?)<\/a>/g)].map((x) => x[1].replace(/<[^>]+>/g, '')), hosts.map(label), `${a.name}: source links`);
      for (const h of new Set(hosts)) assert.equal(src[1].replace(/<[^>]+>/g, '').split(h).length - 1, 1, `${a.name}: ${h} named once`);
    } else {
      assert.match(m, /<p class="lp-none" data-i18n>目前沒有找到可靠的介紹資料。<\/p>/, `${a.name}: no intro yet`);
    }
    const links = [...m.matchAll(/<a href="([^"]*)" data-k="(\w+)"[^>]*>([^<]*)<\/a>/g)];
    assert.deepEqual(links.map((l) => [l[2], unesc(l[1])]), Object.entries(a.links), `${a.name} links, in the festival’s order`);
    for (const l of links) if (l[2] === 'official') assert.match(l[0], / data-i18n>官方網站<\/a>$/);
  });
  const data = JSON.parse(/window\.FP_LINEUP = (.*);\n/.exec(html)[1]);
  assert.deepEqual(data.acts.map((a) => a.name), lineup.map((a) => a.name));
  for (const a of data.acts) assert.deepEqual(Object.keys(a).filter((k) => !['id', 'name', 'en'].includes(k)), [], `${a.name}: one copy of the intro and links, in the page`);
  assert.deepEqual(data.acts.map((a) => a.id), lineup.map((a) => lineupId(a.page)), 'each act carries its id for 想看');
  assert.deepEqual(data.demo, { slug: ev.demo, name: demoEv.name, nameEn: demoEv.nameEn });
  // It can go on the Home Screen as the same app the planner will be (marks made there stay there), and on an iPhone
  // the card shows Safari's five steps as pictures (core/a2hs.js, shared with the planner's walkthrough).
  assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/);
  const man = JSON.parse(fs.readFileSync(path.join(site, 'manifest.webmanifest'), 'utf8'));
  assert.deepEqual([man.id, man.start_url, man.scope, man.display, man.name], ['./', './', './', 'standalone', ev.name], 'the planner’s manifest');
  assert.deepEqual(data.iosInstallSteps, [1, 2, 3, 4, 5].map((i) => `a2hs/step${i}.webp`));
  assert.deepEqual(data.iosInstallStepsBefore27, [1, 2, 3, 4, 5].map((i) => `a2hs/step${i}-ios26.webp`));
  for (const f of [...data.iosInstallSteps, ...data.iosInstallStepsBefore27]) assert.ok(fs.existsSync(path.join(site, f)), f);
  // This page's own pictures (taken on it: its icon, name and address), not the planner's.
  for (const f of [...data.iosInstallSteps, ...data.iosInstallStepsBefore27]) {
    const own = path.join(ROOT, 'events', SLUG, 'assets', f);
    assert.ok(fs.existsSync(own) && fs.readFileSync(path.join(site, f)).equals(fs.readFileSync(own)), `${f} is ${SLUG}'s own`);
  }
  assert.match(html, /window\.FP_A2HS = /, 'the shared add-to-Home-Screen helpers are in the page');
  // A Markdown copy of the page, pointed to from the page and from its response headers, with the same facts: the
  // acts, their intros and sources, the links the festival lists, and where to go next.
  assert.match(html, /<link rel="alternate" type="text\/markdown" href="index\.md">/);
  const md = fs.readFileSync(path.join(site, 'index.md'), 'utf8');
  assert.ok(md.startsWith(`# ${title}\n\n${desc}\n`), md.slice(0, 200));
  for (const a of lineup) {
    assert.ok(md.includes(`\n### ${a.name}${a.en ? `（${a.en}）` : ''}\n`), `${a.name} in the Markdown copy`);
    const bio = artists[a.name]?.bio;
    assert.ok(md.includes(bio ? `\n${bio}\n` : '\n目前沒有找到可靠的介紹資料。\n'), `${a.name} intro`);
    for (const s of bio ? artists[a.name].sources : []) assert.ok(md.includes(s), s);
    for (const u of Object.values(a.links)) assert.ok(md.includes(`：${u}\n`), u);
  }
  for (const u of [ev.urls.site, ev.urls.official, `${HOST}/${ev.demo}/?try`, `${HOST}/claude/`]) assert.ok(md.includes(u), u);
  assert.ok(md.endsWith(`\n${ev.sourceNote}\n`), 'where the facts come from');
  assert.equal(fs.readFileSync(path.join(out, '_headers'), 'utf8'), `/${SLUG}/\n  Link: <index.md>; rel="alternate"; type="text/markdown"\n`);
  assert.match(fs.readFileSync(path.join(out, '_redirects'), 'utf8'), new RegExp(`^/${SLUG} /${SLUG}/ 301$`, 'm'));
  assert.equal(fs.existsSync(path.join(out + '-art', SLUG)), false, 'no single-file artifact without a timetable');
  fs.rmSync(out, { recursive: true, force: true });
  fs.rmSync(out + '-art', { recursive: true, force: true });
});

test('the lineup page lists the newest announcement first, each announcement in the festival’s own order', () => {
  const act = (name, added) => ({ name, added });
  const list = [act('A', '2026-11-19'), act('B', '2026-12-03'), act('C', '2026-11-19'), act('D', '2026-12-03'), act('E', '2026-12-10')];
  assert.deepEqual(lineupOrder(list).map((a) => a.name), ['E', 'B', 'D', 'A', 'C']);
  assert.deepEqual(list.map((a) => a.name), ['A', 'B', 'C', 'D', 'E'], 'lineup.json keeps the festival’s order');
  // On the page, in the Markdown copy and in the description.
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-lineup-order-'));
  buildEvent(lineupEvent(), { out, artifactOut: out + '-art' });
  const { lineup } = lineupEvent();
  const names = lineupOrder(lineup).map((a) => a.name);
  const html = fs.readFileSync(path.join(out, SLUG, 'index.html'), 'utf8');
  assert.deepEqual([...html.matchAll(/<button type="button" class="lu-open"[^>]*><b>(.*?)<\/b>/g)].map((m) => unesc(m[1].replace(/<wbr>/g, ''))), names);
  const md = fs.readFileSync(path.join(out, SLUG, 'index.md'), 'utf8');
  assert.deepEqual([...md.matchAll(/^### (.*?)(?:（.*）)?$/gm)].map((m) => m[1].replace(/\\(.)/g, '$1')), names);
  assert.ok(unesc(/<meta name="description" content="([^"]*)">/.exec(html)[1]).includes(`：${names[0]}、`), 'the description names the newest first');
  fs.rmSync(out, { recursive: true, force: true });
  fs.rmSync(out + '-art', { recursive: true, force: true });
});

test('an act’s name breaks between words, and where Chinese meets Latin letters with no space between them', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-lineup-names-'));
  const e = lineupEvent();
  const names = { '馬克SAVAGE.M': '馬克<wbr>SAVAGE.M', 'ABC樂團': 'ABC<wbr>樂團', "我是機車少女 I'mdifficult": "我是機車少女 I'mdifficult", 'icyball 冰球樂團': 'icyball 冰球樂團', 'The HU': 'The HU', '洪榮宏': '洪榮宏' };
  e.lineup = Object.keys(names).map((name, i) => ({ name, page: `https://megaportfest.com/portfolio-item/name-${i + 1}/`, links: {}, added: e.event.dataDate }));
  e.artists = {};
  e.guides = null; // they are about the real acts
  buildEvent(e, { out, artifactOut: out + '-art' });
  const html = fs.readFileSync(path.join(out, SLUG, 'index.html'), 'utf8');
  // On its tile and in the list after the acts (for readers without JavaScript).
  assert.deepEqual([...html.matchAll(/<button type="button" class="lu-open"[^>]*><b>(.*?)<\/b>/g)].map((m) => m[1]), Object.values(names));
  assert.deepEqual([...html.matchAll(/<article class="lu-act" data-i="\d+"><h3>(.*?)<\/h3>/g)].map((m) => m[1]), Object.values(names));
  fs.rmSync(out, { recursive: true, force: true });
  fs.rmSync(out + '-art', { recursive: true, force: true });
});

test(`the search field comes once the lineup has ${LINEUP_SEARCH_MIN} acts, not before`, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-lineup-search-'));
  const html = (n) => {
    const e = lineupEvent();
    // The real acts, then made-up ones if the real lineup is shorter than n.
    e.lineup = Array.from({ length: n }, (_, i) => e.lineup[i] || { name: `Test Act ${i + 1}`, page: `https://megaportfest.com/portfolio-item/test-act-${i + 1}/`, links: {}, added: e.event.dataDate });
    e.artists = {}; // intros of acts cut from the lineup would point at sites no longer in it
    e.guides = null; // and so would their guides
    buildEvent(e, { out, artifactOut: out + '-art' });
    return fs.readFileSync(path.join(out, SLUG, 'index.html'), 'utf8');
  };
  const short = html(LINEUP_SEARCH_MIN - 1);
  assert.match(short, /<div class="lu-dock" id="luDock"><p class="lu-bar" id="luBar" role="status" hidden><\/p><\/div>/, 'only the 想看 count');
  assert.doesNotMatch(short, /class="app lu-app has-search"|id="luSearch"/);
  const long = html(LINEUP_SEARCH_MIN);
  assert.match(long, /<div class="app lu-app has-search">/);
  assert.match(long, /<div class="lu-dock" id="luDock"><p class="lu-bar" id="luBar" role="status" hidden><\/p><label class="lu-search">[\s\S]*?<input id="luSearch" type="search" placeholder="搜尋藝人"/);
  fs.rmSync(out, { recursive: true, force: true });
  fs.rmSync(out + '-art', { recursive: true, force: true });
});

test('the homepage, llms.txt and the sitemap say how many acts are out, and as of when', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-lineup-site-'));
  buildSite({ out });
  const { event: ev, tryout: lineup } = loadEvent(SLUG); // one row per set announced
  const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  const t = new RegExp(`<a class="ticket"[^>]* href="${SLUG}/"[\\s\\S]*?</a>`).exec(html)?.[0] || '';
  assert.ok(t.includes("data-days='[]'"), 'no dates yet');
  assert.match(t, new RegExp(`<p class="t-where">已公布 ${lineup.length} 組陣容・每年更新</p>`));
  const line = fs.readFileSync(path.join(out, 'llms.txt'), 'utf8').split('\n').find((l) => l.includes(`(${HOST}/${SLUG}/)`));
  assert.ok(line.includes(`已公布 ${lineup.length} 組陣容（${slash(ev.dataDate)}）`), line);
  assert.ok(line.includes('時間表待公布') && line.includes(ev.subtitle), line);
  assert.ok(fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8').includes(`<loc>${HOST}/${SLUG}/</loc><lastmod>${ev.dataDate}</lastmod>`));
  fs.rmSync(out, { recursive: true, force: true });
});

test('every line of the lineup page has its English version in core/i18n.js', () => {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'core', 'i18n.js'), 'utf8'), ctx);
  const en = ctx.window.FP_I18N.en;
  const src = fs.readFileSync(path.join(ROOT, 'core', 'lineup.js'), 'utf8');
  const keys = [...src.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]);
  assert.ok(keys.length > 5);
  assert.deepEqual(keys.filter((k) => !en[k]), []);
  // And every line the page itself marks for translation (the intros' lines and the links the card shows), with an act
  // that has no intro yet.
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-lineup-i18n-'));
  const e = lineupEvent();
  e.lineup = [...e.lineup, { name: 'Test Act', page: 'https://megaportfest.com/portfolio-item/test-act/', links: {}, added: e.event.dataDate }];
  buildEvent(e, { out, artifactOut: out + '-art' });
  const html = fs.readFileSync(path.join(out, SLUG, 'index.html'), 'utf8');
  const marked = [...new Set([...html.matchAll(/ data-i18n>([^<]+)</g)].map((m) => unesc(m[1])))];
  for (const k of ['資料來源：', '頁面', '目前沒有找到可靠的介紹資料。', '官方網站', '用 Claude 做你自己的排團工具']) assert.ok(marked.includes(k), k);
  assert.deepEqual(marked.filter((k) => !en[k]), []);
  fs.rmSync(out, { recursive: true, force: true });
  fs.rmSync(out + '-art', { recursive: true, force: true });
});

test('an act’s id is the last part of its page address on the festival site: it stays when the name is written differently', () => {
  assert.equal(lineupId('https://megaportfest.com/portfolio-item/the-hu/'), 'the-hu');
  assert.equal(lineupId('https://megaportfest.com/portfolio-item/%e6%b4%aa%e6%a6%ae%e5%ae%8f/'), '洪榮宏');
  assert.equal(lineupId('https://megaportfest.com/portfolio-item/SiM'), 'sim');
  const ids = lineupEvent().lineup.map((a) => lineupId(a.page));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every(Boolean));
});

test('after the timetable: each act on the lineup finds its sets, by name, English name or a "lineup" id on the set', () => {
  const { e, ids } = plannerWithLineup();
  assert.deepEqual(validate(e).errors, []);
  const map = lineupSets(e.lineup, e.schedule);
  assert.deepEqual(map['fire-ex'], [ids.fire]);
  assert.deepEqual(map.tagged, [ids.tagged], '"[JP]" and the like don’t count');
  assert.deepEqual(map.linked, [ids.linked]);
  const lost = clone(e);
  lost.lineup.push({ name: '沒有出現的團', page: 'https://megaportfest.com/portfolio-item/gone/', links: {} });
  assert.ok(validate(lost).errors.some((m) => /沒有出現的團/.test(m) && /lineup/.test(m)), 'an act with no set is an error (its 想看 would be lost)');
  const stray = clone(e);
  stray.schedule[0] = { ...stray.schedule[0], lineup: 'nobody' };
  assert.ok(validate(stray).errors.some((m) => /nobody/.test(m)), 'a set’s lineup id is an act on the lineup');
  // The planner gets the map (website only: the single file never had the lineup page's marks).
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-want-'));
  process.env.FP_BUILD = 'want-test';
  try { buildEvent(e, { out, artifactOut: out + '-art' }); } finally { delete process.env.FP_BUILD; }
  const evt = (file) => { const ctx = { window: {} }; vm.runInNewContext(/window\.FP_EVENT = .*;\n/.exec(fs.readFileSync(file, 'utf8'))[0], ctx); return ctx.window.FP_EVENT; };
  const site = fs.readdirSync(path.join(out, e.slug)).find((f) => /^data.*\.js$/.test(f));
  assert.deepEqual(JSON.parse(JSON.stringify(evt(path.join(out, e.slug, site)).wants)), map);
  assert.equal(evt(path.join(out + '-art', e.slug, 'index.html')).wants, undefined);
  fs.rmSync(out, { recursive: true, force: true });
  fs.rmSync(out + '-art', { recursive: true, force: true });
});
