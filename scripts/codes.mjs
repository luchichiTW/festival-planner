#!/usr/bin/env node
// The permanent numbers behind backup links (scripts/lib/codes.mjs says why they never change).
//   node scripts/codes.mjs <slug> --write   → gives new sets and guides a number in events/<slug>/data/codes.json
//   node scripts/codes.mjs --check          → every event: numbers there and right, and none given out before changed
//                                             (against the last commit and the last release). Exit 1 when not.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, listEvents, loadEvent } from './validate.mjs';
import { brokenCodes, checkCodes, withCodes } from './lib/codes.mjs';

const git = (...args) => { try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
export function writeCodes(slug) {
  const loaded = loadEvent(slug);
  const codes = withCodes(loaded);
  const line = (o) => Object.entries(o).map(([id, n]) => `    ${JSON.stringify(id)}: ${n}`).join(',\n');
  fs.writeFileSync(path.join(loaded.dir, 'data', 'codes.json'), `{\n  "shows": {\n${line(codes.shows)}\n  },\n  "guides": {\n${line(codes.guides)}\n  }\n}\n`);
  const was = (kind) => Object.keys(codes[kind]).length - Object.keys(loaded.codes?.[kind] || {}).length;
  return { shows: was('shows'), guides: was('guides') };
}

// A release tag is <slug>@<version>. No git, or a checkout without tags (CI): only the versions there are compared.
export function checkAll() {
  const wrong = [];
  for (const slug of listEvents()) {
    let loaded;
    try { loaded = loadEvent(slug); } catch (e) { wrong.push(`${slug}：${e.message}`); continue; }
    checkCodes(loaded, (m) => wrong.push(`${slug}：${m}`));
    const file = `events/${slug}/data/codes.json`;
    const tag = git('describe', '--tags', '--abbrev=0', '--match', `${slug}@*`);
    for (const [rev, what] of [['HEAD', '上一個 commit'], [tag, tag]]) {
      const old = rev && git('show', `${rev}:${file}`);
      if (old) brokenCodes(JSON.parse(old), loaded.codes).forEach((m) => wrong.push(`${slug}：${m}（和 ${what} 比）`));
    }
  }
  return [...new Set(wrong)];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const slug = args.find((a) => !a.startsWith('--'));
  if (slug && args.includes('--write')) {
    const n = writeCodes(slug);
    console.log(`${slug}：新增 ${n.shows} 場、${n.guides} 份指南的編號`);
  } else if (!args.includes('--check')) { console.error('用法：node scripts/codes.mjs <活動代號> --write，或 node scripts/codes.mjs --check'); process.exit(2); }
  const wrong = checkAll();
  wrong.forEach((m) => console.error(`  ✗ ${m}`));
  if (wrong.length) process.exit(1);
  console.log('備份連結的編號都對');
}
