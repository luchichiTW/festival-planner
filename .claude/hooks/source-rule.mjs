// PreToolUse hook (.claude/settings.json): stops Claude from reading a site that says it may not be used, before the
// request goes out. The list is scripts/lib/sources.mjs. Exit code 2 blocks the call and tells Claude why.
import { NOT_ALLOWED, hostOf, notReadable, under } from '../../scripts/lib/sources.mjs';

let input = '';
for await (const chunk of process.stdin) input += chunk;
const { tool_name: tool = '', tool_input: args = {} } = JSON.parse(input);

// In a shell command only what fetches counts: searching the repo for a site's name is fine.
const FETCHES = /\b(curl|wget|fetch|urllib|urlopen|requests|httpx|aiohttp|axios|yt-dlp|spotdl|puppeteer|playwright)\b/;
const urls = tool === 'Bash'
  ? (FETCHES.test(args.command || '') ? args.command.match(/https?:\/\/[^\s'"`<>\\)]+/g) || [] : [])
  : [args.url].filter(Boolean).map((u) => (/^https?:\/\//.test(u) ? u : `https://${u}`));
// A browser may open YouTube and Spotify, to look at a player; a program may not read their pages.
const banned = (u) => Object.keys(NOT_ALLOWED).find((s) => under(hostOf(u), s));
const why = (u) => (/^(Bash|WebFetch)$/.test(tool) ? notReadable(u) : (banned(u) && NOT_ALLOWED[banned(u)]) || '');

const no = urls.map((u) => [u, why(u)]).filter(([, w]) => w);
if (no.length) {
  console.error(`這個網站標明不能用，不要讀，也不要換工具繞過去：\n${no.map(([u, w]) => `- ${u}：${w}`).join('\n')}\n改用別的來源；找不到就不寫。規則見 .claude/skills/artist-guide 的「來源」，清單在 scripts/lib/sources.mjs。`);
  process.exit(2);
}
