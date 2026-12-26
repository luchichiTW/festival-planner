// The shared rules reach every event and everyone who forks the repo: one place for them, linked from each event, with the
// skills, hooks and checks they name really there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../scripts/validate.mjs';
import { CLAUDE_RULES } from '../scripts/lib/pages.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const shared = read('CLAUDE.md');
const section = /\n## 每個活動都適用的規則\n([\s\S]*?)\n## /.exec(shared)?.[1] || '';

test('every event has a CLAUDE.md that links to the shared rules', () => {
  assert.ok(section, 'CLAUDE.md has 「每個活動都適用的規則」');
  for (const slug of fs.readdirSync(path.join(ROOT, 'events')).filter((d) => fs.existsSync(path.join(ROOT, 'events', d, 'event.json')) && !fs.existsSync(path.join(ROOT, 'events', d, 'timetable.json')))) {
    const f = `events/${slug}/CLAUDE.md`;
    assert.ok(fs.existsSync(path.join(ROOT, f)), `${f}: missing`);
    assert.match(read(f), /\]\(\.\.\/\.\.\/CLAUDE\.md\)/, `${f}: links to the shared CLAUDE.md`);
  }
});

test('the skills and hooks the rules rely on are in the repo, and no rule file names a private path', () => {
  const hooks = Object.values(JSON.parse(read('.claude/settings.json')).hooks).flat().flatMap((h) => h.hooks.map((x) => x.command));
  const files = hooks.map((c) => /\.claude\/hooks\/[\w-]+\.mjs/.exec(c)?.[0]);
  assert.ok(files.length >= 2 && files.every((f) => f && fs.existsSync(path.join(ROOT, f))), `${files}`);
  const skills = [...new Set([...shared.matchAll(/`\.claude\/skills\/([\w-]+)`/g)].map((m) => m[1]))];
  assert.ok(skills.length >= 2);
  for (const s of skills) assert.match(read(`.claude/skills/${s}/SKILL.md`), new RegExp(`^---\\nname: ${s}\\n`), s);
  for (const f of ['CLAUDE.md', 'README.md', ...skills.map((s) => `.claude/skills/${s}/SKILL.md`), ...files]) assert.doesNotMatch(read(f), /\/Users\//, f);
});

test('people making their own get the rules too: README, the prompt and the Claude page', () => {
  const readme = read('README.md');
  assert.match(readme, /「每個活動都適用的規則」/);
  assert.match(readme, /### 給 AI 的步驟/);
  assert.match(read('site/claude.html'), /\{\{rules\}\}/);
  assert.ok(CLAUDE_RULES.length >= 5 && CLAUDE_RULES.every(([zh, en]) => zh && en));
});
