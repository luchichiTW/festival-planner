// The rules for text written in another language next to the Chinese: guides (data/guides.<lang>.json) and intros
// (artists.json "bioEn", "bioJa"). It says the same as the Chinese, keeps the same manner (.claude/skills/artist-guide),
// and names stay official or as they were written: “Moon Phases” (圓缺) in English, 「圓缺」 in Japanese.
const CJK = /[㐀-鿿぀-ヿ가-힯]/;
// Written in Chinese only: what a Japanese sentence can not hold outside a name or a title.
const CHINESE = /[團樂專會國發來對們這說聽體獎灣臺學聲變實擔應當點氣廣黨覺讀錄圓戲將獨與寫總經數區藝轉歸戰歷參驗傳營單雙邊辦釋鐵顯濟續繼權觀歡勸圍處號擇繪壓隨麼你您她它沒嗎吧呢讓哪怎啦從裡頻黑]|官方/;
const KANA = /[぀-ヿ]/;

const KINDS = ['官方 MV', '動畫 MV', '官方音訊', '現場影像', '官方影片', '專輯', 'EP'];
const kinds = (names) => Object.fromEntries(KINDS.map((k, i) => [k, names[i]]));

export const LANGS = {
  en: {
    name: '英文',
    // Original names stay, in brackets or in the quotes of a title.
    plain: (s) => s.replace(/\([^()]*\)/g, '').replace(/“[^”]*”/g, ''),
    left: (s) => (CJK.test(s) ? '中日文（原文的名稱放在括號裡：“Moon Phases” (圓缺)）' : ''),
    // What to feel or listen for is the visitor's own, as in the Chinese; no rankings either.
    led: /\b(?:you|your|listen (?:for|out)|notice|try to|check out|must-(?:see|hear))\b/i,
    ranked: /\bcharts?\b|\bchart-|\bOricon\b|\branked\b|\bnumber one\b|\bNo\. ?\d/i,
    // 〈歌〉 and 《專輯》 in this language's quotes.
    quoted: (s) => s.replace(/[〈《]([^〉》]*)[〉》]/g, '“$1”'),
    kinds: kinds(['Official music video', 'Animated music video', 'Official audio', 'Live video', 'Official video', 'Album', 'EP']),
    line: 90, // characters of oneLine that fit a row of 陣容
  },
  ja: {
    name: '日文',
    plain: (s) => s.replace(/（[^（）]*）|「[^「」]*」|『[^『』]*』/g, ''),
    left: (s) => (CHINESE.test(s) ? `中文字「${CHINESE.exec(s)[0]}」（原文的名稱放在「」『』或（）裡）` : (s.match(/[㐀-鿿]/g) || []).length > 8 && !KANA.test(s) ? '沒有假名的句子' : ''),
    led: /あなた|聴いてみ|聴いてほし|てください|ましょう|注目|耳を澄ま|見逃せ|必聴|必見|ぜひ|おすすめ|お勧め|チェック|聴きどころ|見どころ/,
    ranked: /\d+\s*位|[一二三首]位|チャート|オリコン|Oricon|ランキング/i,
    quoted: (s) => s.replace(/〈([^〉]*)〉/g, '「$1」').replace(/《([^》]*)》/g, '『$1』'),
    kinds: kinds(['公式MV', 'アニメーションMV', '公式音源', 'ライブ映像', '公式動画', 'アルバム', 'EP']),
    line: 48,
  },
};
export const suffix = (lang) => lang[0].toUpperCase() + lang.slice(1); // bioEn, bioJa
const years = (s) => [...new Set(String(s).match(/(?:19|20)\d{2}/g) || [])].sort().join('、');

// what: where the text is; zh: the Chinese it stands for (left out: nothing to compare the years with).
export function checkWords(lang, what, text, zh, err) {
  const { name, plain, left, led, ranked } = LANGS[lang];
  if (typeof text !== 'string' || !text.trim()) { err(`缺少 ${what}`); return; }
  const s = plain(text);
  const at = `（「${text.slice(0, 40)}…」）`;
  if (left(s)) err(`${what} 還有${left(s)}${at}`);
  if (led.test(s)) err(`${what} 有「${led.exec(s)[0]}」，換一個說法${at}`);
  if (ranked.test(s)) err(`${what} 寫了排名${at}`);
  if (zh !== undefined && years(text) !== years(zh)) err(`${what} 的年份和中文不一樣（中文 ${years(zh) || '沒有'}，${name} ${years(text) || '沒有'}）`);
}
