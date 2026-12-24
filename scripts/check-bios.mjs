#!/usr/bin/env node
// 核對藝人簡介：每個年份、作品名、英文名都要在 sources 列的頁面上找得到，也不能照抄頁面上的句子。
//   node scripts/check-bios.mjs <slug> [--only "<名字>"]
// 只是第一關：獎項是「得到」還是「入圍」、是不是這一組的事，還是要打開來源自己讀過。
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEvent } from './validate.mjs';
import { page as read } from './lib/sources.mjs';

const ENTITIES = { amp: '&', nbsp: ' ', quot: '"', lt: '<', gt: '>', rsquo: "'", lsquo: "'" };
export const plain = (html) => html
  .replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&(\w+);/g, (m, n) => ENTITIES[n] ?? m)
  .replace(/\s+/g, ' ').trim();
// How two spellings of the same words are compared: no spaces or apostrophes, 臺 as 台, full-width as half-width.
const flat = (s) => s.normalize('NFKC').toLowerCase().replace(/臺/g, '台').replace(/[\s'’‘]/g, '');

const TITLE = /[《〈]([^》〉]+)[》〉]/g;
export function missing(bio, page) {
  const on = flat(page);
  const facts = [...(bio.match(/\d{4}/g) || []), ...[...bio.matchAll(TITLE)].map((m) => m[1]), ...(bio.replace(TITLE, ' ').match(/[A-Za-z][A-Za-z0-9.&'’ ]*[A-Za-z0-9]/g) || [])];
  return [...new Set(facts)].filter((f) => !on.includes(flat(f)));
}
// Runs of text the intro shares with the page. Titles and awards are facts and read the same everywhere.
const RUN = 12;
export function copied(bio, page) {
  const on = flat(page);
  return bio.replace(TITLE, '。').replace(/第 ?\d+ ?屆[^，。；、]*/g, '。').split(/[。；]/).flatMap((part) => {
    const runs = [];
    for (let i = 0; i + RUN <= part.length;) {
      let end = i + RUN;
      if (!on.includes(flat(part.slice(i, end)))) { i++; continue; }
      while (end < part.length && on.includes(flat(part.slice(i, end + 1)))) end++;
      runs.push(part.slice(i, end).replace(/^[\s，、]+|[\s，、]+$/g, ''));
      i = end;
    }
    return runs.filter((r) => r.length >= RUN && !/[獎賞]$/.test(r) && (r.match(/[㐀-鿿]/g) || []).length >= 8);
  });
}

async function main([slug, ...rest]) {
  if (!slug) { console.error('用法：node scripts/check-bios.mjs <slug> [--only "<名字>"]'); process.exit(1); }
  const only = rest[rest.indexOf('--only') + 1];
  const acts = Object.entries(loadEvent(slug).artists).filter(([n, a]) => a.bio && (!rest.includes('--only') || n === only));
  if (!acts.length) { console.error('沒有符合的簡介'); process.exit(1); }
  const rows = await Promise.all(acts.map(async ([name, a]) => {
    const pages = await Promise.all((a.sources || []).map((u) => read(u).then((r) => ({ text: plain(r.text), why: r.why })).catch((e) => ({ text: '', why: e.message }))));
    const page = pages.map((p) => p.text).join('\n');
    const notes = [
      ...(a.sources?.length ? [] : ['沒有來源']),
      ...a.sources.flatMap((u, i) => (pages[i].text.length < 300 ? [`讀不到內容${pages[i].why ? `（${pages[i].why}）` : ''}，要自己打開看：${u}`] : [])),
      ...missing(a.bio, page).map((x) => `來源裡找不到「${x}」`),
      ...copied(a.bio, page).map((x) => `跟來源的句子一樣：「${x}」`),
    ];
    return { name, notes };
  }));
  for (const { name, notes } of rows) console.log(`${notes.length ? '!' : '✓'} ${name}${notes.map((n) => `\n    ${n}`).join('')}`);
  const bad = rows.filter((r) => r.notes.length).length;
  console.log(`\n${rows.length} 組簡介：${rows.length - bad} 組對得上，${bad} 組要人看`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
