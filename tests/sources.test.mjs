// Which sites facts may come from (scripts/lib/sources.mjs): one list, kept by validate, the scripts and the hook.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, loadEvent, validate } from '../scripts/validate.mjs';
import { notASource, notReadable, robotsAllow, page } from '../scripts/lib/sources.mjs';

const clone = (x) => JSON.parse(JSON.stringify(x));

test('a site that says no is out, one that says nothing is not', () => {
  for (const u of ['https://blow.streetvoice.com/1/', 'https://streetvoice.com/a/', 'https://www.storm.mg/a', 'https://stars.udn.com/a', 'https://music-tw.line.me/a', 'https://tw.news.yahoo.com/a', 'https://news.yahoo.co.jp/a', 'https://www.youtube.com/watch?v=x', 'https://open.spotify.com/album/x']) assert.ok(notASource(u), u);
  for (const u of ['https://www.cna.com.tw/a', 'https://megaportfest.com/', 'https://music.apple.com/tw/artist/1', 'https://today.line.me/a', 'https://notstreetvoice.com/', 'https://example.com/?u=storm.mg']) assert.equal(notASource(u), '', u);
  assert.equal(notReadable('https://www.youtube.com/oembed?format=json&url=x'), '', 'YouTube’s lookup is made for programs');
  assert.ok(notReadable('https://open.spotify.com/embed/album/x'));
});

test('robots.txt: the rules for assistants, else the ones for all', () => {
  assert.equal(robotsAllow('', '/a'), true);
  assert.equal(robotsAllow('User-agent: *\nDisallow: /private', '/private/a'), false);
  assert.equal(robotsAllow('User-agent: *\nDisallow: /private\nAllow: /private/ok', '/private/ok/1'), true);
  assert.equal(robotsAllow('User-agent: Claude-User\nUser-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /', '/a'), false);
  assert.equal(robotsAllow('User-agent: ClaudeBot\nDisallow: /', '/a'), true, 'that one gathers training data; this reads one page for someone');
  assert.equal(robotsAllow('User-agent: *\nContent-Signal: search=yes,ai-train=no,use=reference\nAllow: /\n\nUser-agent: anthropic-ai\nDisallow: /', '/a'), true, 'no training, but referring to it is fine');
});

test('a page that may not be read is not asked for', async () => {
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (u) => { asked.push(String(u)); return new Response('User-agent: *\nDisallow: /no'); };
  try {
    assert.match((await page('https://blow.streetvoice.com/1/')).why, /書面同意/);
    assert.deepEqual(asked, []);
    assert.match((await page('https://robots.example/no/1')).why, /robots\.txt/);
    assert.deepEqual(asked, ['https://robots.example/robots.txt']);
  } finally { globalThis.fetch = real; }
});

test('validate: an intro or a list with such a site stops the build, in every event', () => {
  const ev = loadEvent('megaport2027');
  const name = Object.keys(ev.artists).find((n) => ev.artists[n].bio);
  const errs = (change) => { const c = clone(ev); change(c); return validate(c).errors.join('\n'); };
  assert.equal(errs(() => {}), '');
  assert.match(errs((c) => { c.artists[name].sources.push('https://blow.streetvoice.com/1/'); }), /來源 https:\/\/blow\.streetvoice\.com\/1\/ 不能用：條款/);
  assert.match(errs((c) => { c.event.rules.bioMedia.push('www.storm.mg'); }), /rules\.bioMedia 的 www\.storm\.mg 不能用/);
  const past = loadEvent('vagabond2026');
  assert.deepEqual(validate(past).errors, []);
  Object.values(past.artists).find((a) => a.picks && Object.keys(a.picks).length).picks.youtube.sources = ['https://blow.streetvoice.com/1/'];
  assert.match(validate(past).errors.join(), /blow\.streetvoice\.com\/1\/ 不能用/, 'also where a recommended song comes from');
});

test('the hook stops Claude before such a page is read, and nothing else', () => {
  const run = (tool_name, tool_input) => spawnSync(process.execPath, [path.join(ROOT, '.claude/hooks/source-rule.mjs')], { input: JSON.stringify({ tool_name, tool_input }), encoding: 'utf8' });
  const no = run('WebFetch', { url: 'https://www.storm.mg/lifestyle/1' });
  assert.equal(no.status, 2);
  assert.match(no.stderr, /標明不能用/);
  assert.equal(run('Bash', { command: 'curl -s "https://www.youtube.com/watch?v=x"' }).status, 2);
  assert.equal(run('mcp__Claude_Browser__navigate', { url: 'streetvoice.com/a' }).status, 2);
  for (const [tool, input] of [
    ['WebFetch', { url: 'https://www.cna.com.tw/news/1' }],
    ['Bash', { command: 'grep -rn "https://storm.mg/" events' }],
    ['Bash', { command: 'curl -s "https://www.youtube.com/oembed?format=json&url=x"' }],
    ['mcp__Claude_Browser__navigate', { url: 'https://www.youtube.com/watch?v=x' }],
    ['mcp__Claude_Browser__preview_start', { name: 'site' }],
  ]) assert.equal(run(tool, input).status, 0, `${tool} ${JSON.stringify(input)}`);
});
