// The rules for text written in English next to the Chinese: guides (data/guides.en.json) and intros (artists.json
// "bioEn"). It says the same as the Chinese, keeps the same manner (.claude/skills/artist-guide), and an original
// title or name may follow in brackets: “Moon Phases” (圓缺).
const CJK = /[㐀-鿿぀-ヿ가-힯]/;
// Original names stay, in brackets or in the quotes of a title.
const withoutNames = (s) => s.replace(/\([^()]*\)/g, '').replace(/“[^”]*”/g, '');
// What to feel or listen for is the visitor's own, as in the Chinese; no rankings either.
const LED = /\b(?:you|your|listen (?:for|out)|notice|try to|check out|must-(?:see|hear))\b/i;
const RANKED = /\bcharts?\b|\bchart-|\bOricon\b|\branked\b|\bnumber one\b|\bNo\. ?\d/i;
const years = (s) => [...new Set(String(s).match(/(?:19|20)\d{2}/g) || [])].sort().join('、');

// what: where the text is; zh: the Chinese it stands for (left out: nothing to compare the years with).
export function checkEnglish(what, en, zh, err) {
  if (typeof en !== 'string' || !en.trim()) { err(`缺少 ${what}`); return; }
  if (CJK.test(withoutNames(en))) err(`${what} 還有中日文（原文的名稱放在括號裡：“Moon Phases” (圓缺)）：「${en.slice(0, 40)}…」`);
  const led = LED.exec(withoutNames(en));
  if (led) err(`${what} 有「${led[0]}」，換一個說法（「${en.slice(0, 40)}…」）`);
  if (RANKED.test(withoutNames(en))) err(`${what} 寫了排名（「${en.slice(0, 40)}…」）`);
  if (zh !== undefined && years(en) !== years(zh)) err(`${what} 的年份和中文不一樣（中文 ${years(zh) || '沒有'}，英文 ${years(en) || '沒有'}）`);
}
