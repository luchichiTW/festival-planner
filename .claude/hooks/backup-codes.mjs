// PostToolUse hook (.claude/settings.json): after an edit to an event's acts, timetable or guides, checks that the
// permanent numbers behind backup links still hold (scripts/lib/codes.mjs). Exit code 2 tells Claude what to put right.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let input = '';
for await (const chunk of process.stdin) input += chunk;
const { tool_name: tool = '', tool_input: args = {} } = JSON.parse(input);

const DATA = /^events\/[^/]+\/data\/(codes|tryout|schedule|guides)\.json$/;
const touched = tool === 'Bash'
  ? execFileSync('git', ['status', '--porcelain', '--no-renames', '--', 'events'], { cwd: root, encoding: 'utf8' }).split('\n').some((l) => DATA.test(l.slice(3)))
  : DATA.test(path.relative(root, args.file_path || ''));
if (touched) {
  const { checkAll } = await import('../../scripts/codes.mjs');
  const wrong = checkAll();
  if (wrong.length) {
    console.error(`備份連結的永久編號不對，舊連結會還原成別的演出或指南：\n${wrong.map((m) => `- ${m}`).join('\n')}\n新加的演出或指南跑 node scripts/codes.mjs <活動代號> --write；已經給過的編號不能改、不能刪、不能給別人。規則在 CLAUDE.md 的「備份連結的編號」。`);
    process.exit(2);
  }
}
