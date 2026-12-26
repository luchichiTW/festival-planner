// The page's own words. A performer may be one person, so a set or an act is 這場／演出／組, never 「團」.
// 排團工具 (the tool's name) and 撞團抽籤 (the draw's name) stay; what one does with it is 排.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from '../scripts/validate.mjs';
import { COMMENTS, strip } from '../scripts/lib/html.mjs';
import { LANGS } from '../scripts/lib/languages.mjs';
import { FEATURES, FAQ, FAQ_GUIDES, FAQ_OWN } from '../scripts/lib/copy.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const bad = (s) => /團/.test(s.replace(/排團(?=工具|表)|撞團抽籤/g, ''));
const ctx = { window: {} };
vm.runInNewContext(read('core/i18n.js'), ctx);
vm.runInNewContext(read('core/i18n.ja.js'), ctx);
const { en, ja } = ctx.window.FP_I18N;
const files = fs.readdirSync(path.join(ROOT, 'core')).filter((f) => f.endsWith('.js') && !f.startsWith('i18n.'));
const said = files.flatMap((f) => [...read(`core/${f}`).replace(/^\s*\/\/.*$/gm, '').matchAll(/\bt\('([^']+)'/g)].map((m) => [f, m[1]]));

test('no wording calls a performer 「團」', () => {
  assert.ok(said.length > 100, 'the t() calls are found');
  assert.deepEqual(said.filter(([, s]) => bad(s)), []);
  assert.deepEqual(Object.keys(en).filter(bad), []);
  const page = strip(read('core/index.html'), COMMENTS);
  assert.deepEqual(page.match(/[^<>"]*團[^<>"]*/g)?.filter(bad) || [], []);
  assert.deepEqual([...FEATURES, ...FAQ, ...FAQ_GUIDES, ...FAQ_OWN].flatMap((x) => Object.values(x)).filter((s) => typeof s === 'string' && bad(s)), []);
});

test('every wording has its English', () => {
  assert.deepEqual([...new Set(said.map(([, s]) => s))].filter((s) => /[㐀-鿿]/.test(s) && !(s in en)), []);
});

test('Japanese has every wording English has, with the same values to fill in', () => {
  assert.deepEqual(Object.keys(en).filter((k) => !(k in ja)), []);
  assert.deepEqual(Object.keys(ja).filter((k) => !(k in en)), []);
  const slots = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
  assert.deepEqual(Object.keys(ja).filter((k) => slots(ja[k]) !== slots(k)), []);
  // No Chinese left in it: a sentence has kana, and none of the characters only Chinese uses.
  const left = Object.keys(ja).filter((k) => LANGS.ja.left(LANGS.ja.plain(ja[k])));
  assert.deepEqual(left, []);
});
