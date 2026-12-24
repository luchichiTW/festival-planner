// data/codes.json: the permanent numbers behind backup links. New acts, cancelled ones, new names and another order must
// never make an old link mean something else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, loadEvent, validate } from '../scripts/validate.mjs';
import { syncTryout } from '../scripts/lineup.mjs';
import { checkAll } from '../scripts/codes.mjs';
import { brokenCodes, seqFor, withCodes } from '../scripts/lib/codes.mjs';
import { keepGuides } from './helpers.mjs';

const SLUG = 'megaport2027';
const base = () => structuredClone(loadEvent(SLUG));
const errs = (change) => { const e = base(); change(e); return validate(e).errors.join('\n'); };

test('every event’s numbers are there, and none given out before was changed', () => assert.deepEqual(checkAll(), []));

test('a number is never given to another act, also not after the newest one cancelled', () => {
  const layout = { days: [{}, {}], stages: [{ id: 'A' }, { id: 'B' }] };
  const act = (name, id) => ({ name, page: `https://example.com/artist/${id}` });
  const add = (rows, acts, codes) => { const t = syncTryout(rows, acts, layout, undefined, codes).rows; return [t, withCodes({ tryout: t, codes })]; };
  let [rows, codes] = add([], [act('X', 'x'), act('Y', 'y')], null);
  assert.deepEqual(codes.shows, { 'act-x': 0, 'act-y': 1 });
  [rows, codes] = add(rows, [act('X', 'x')], codes); // Y cancelled
  assert.deepEqual([rows.map((r) => r.id), codes.shows], [['act-x'], { 'act-x': 0, 'act-y': 1 }], 'Y keeps its number');
  [rows, codes] = add(rows, [act('X', 'x'), act('Z', 'z')], codes);
  assert.equal(codes.shows['act-z'], 2, 'not 1, which was Y');
  [rows, codes] = add(rows, [act('X', 'x'), act('Z', 'z'), act('Y', 'y'), act('洪', '洪')], codes); // Y is back
  assert.deepEqual(codes.shows, { 'act-x': 0, 'act-y': 1, 'act-z': 2, 'act-a3': 3 });
  assert.equal(rows.find((r) => r.id === 'act-y').seq, 1, 'and gets its own number again');
  assert.equal(seqFor(null, 'act-q', [0, 4]), 5, 'without the file: after the highest in use');
});

test('validate stops a new act or guide without a number, a changed one and one that was somebody else’s', () => {
  assert.deepEqual(validate(base()).errors, []);
  assert.match(errs((e) => { e.codes = null; }), /缺少 data\/codes\.json/);
  assert.match(errs((e) => { delete e.codes.shows[e.tryout[3].id]; }), /還沒有它的編號，跑 node scripts\/codes\.mjs megaport2027 --write/);
  assert.match(errs((e) => { delete e.codes.guides[e.guides.lessons[0].id]; }), /guides\.json .*還沒有/);
  assert.match(errs((e) => { e.tryout[3].seq = 99; }), /seq 是 99，但 codes\.json 記的是/);
  assert.match(errs((e) => { const r = e.tryout[3]; r.id = 'act-somebody-new'; }), /用過的（取消了也不能給別人）/);
  assert.match(errs((e) => { e.codes.guides[e.guides.lessons[0].id] = e.codes.guides[e.guides.lessons[1].id]; }), /編號不能重複/);
  assert.match(errs((e) => { e.codes.guides[e.guides.lessons[0].id] = 240; }), /超過 239/);
  // Another order, or an act and its guide gone: nothing to put right.
  assert.equal(errs((e) => { e.guides.lessons.reverse(); }), '');
  assert.equal(errs((e) => { const last = e.guides.lessons.at(-1); keepGuides(e, (g) => g !== last); }), '');
});

test('numbers are only ever added: what an edit took away or changed is named', () => {
  const was = { shows: { a: 0, b: 1 }, guides: { g: 0 } };
  assert.deepEqual(brokenCodes(was, { shows: { a: 0, b: 1, c: 2 }, guides: { h: 1, g: 0 } }), []);
  assert.deepEqual(brokenCodes(was, { shows: { a: 1 }, guides: { g: 0 } }), ['shows "a" 原本是 0，現在變成 1', 'shows "b" 原本是 1，現在不見了']);
  assert.equal(brokenCodes(was, null).length, 3);
});

test('the hook stops an edit that breaks a number, and lets others through', () => {
  const run = (cwd, input) => spawnSync('node', [path.join(cwd, '.claude/hooks/backup-codes.mjs')], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.equal(run(ROOT, { tool_name: 'Edit', tool_input: { file_path: path.join(ROOT, 'events', SLUG, 'data', 'codes.json') } }).status, 0);
  assert.equal(run(ROOT, { tool_name: 'Edit', tool_input: { file_path: path.join(ROOT, 'core', 'app.js') } }).status, 0);
  // A copy of the repo's data with one number changed after a commit.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-codes-'));
  try {
    for (const d of ['scripts', '.claude/hooks', 'events', 'package.json']) fs.cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true });
    const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: dir });
    git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x');
    const file = path.join(dir, 'events', SLUG, 'data', 'codes.json');
    const codes = JSON.parse(fs.readFileSync(file, 'utf8'));
    const [id] = Object.keys(codes.guides);
    delete codes.guides[id];
    codes.guides[id] = 200;
    fs.writeFileSync(file, JSON.stringify(codes));
    for (const input of [{ tool_name: 'Write', tool_input: { file_path: fs.realpathSync(file) } }, { tool_name: 'Bash', tool_input: { command: 'x' } }]) {
      const r = run(fs.realpathSync(dir), input);
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, new RegExp(`guides "${id}" 原本是 \\d+，現在變成 200`));
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
