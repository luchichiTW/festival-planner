// timetable.json, the one file an AI writes to make a planner for another festival (README 「自己做一個」): what has to
// hold before scripts/new-event.mjs builds anything, and the text for the second reading.
//
// A picture is read twice, by two AIs that do not see each other's answer. Where the two differ only the cell is named,
// not what the other one read: that is what makes the first one look at the picture again instead of copying.
import { DATE, HHMM, splitArtists, toMin } from '../validate.mjs';
import { unescapeHtml } from './html.mjs';

export const MAX_STAGES = 16; // one colour each (scripts/new-event.mjs)
// Two spellings of one name: spaces, capitals, full width, and & written as &amp; make no difference.
export const same = (s) => unescapeHtml(String(s ?? '')).normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const text = (s, max) => typeof s === 'string' && !!s.trim() && s.length <= max && !/[<>]|https?:|&(?:#?\w+);/i.test(s);
const at = (s) => `第 ${s.day} 天「${s.stage}」${s.start} 那一格`;

// { errors, ask, shows }: errors stop the build; ask is for the person who wanted the planner, in their words.
export function checkTimetable(d) {
  const errors = [];
  const ask = [];
  const err = (m) => errors.push(m);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.slug || '') || d.slug.length > 30) err('slug 要是 30 字以內的小寫英文、數字和連字號，例如 myfest2027');
  if (!text(d.name, 60)) err('name 要是活動名稱（60 字以內，不能有網址、< > 或 &amp; 這種代碼）');
  if (d.place !== undefined && d.place !== '' && !text(d.place, 60)) err('place 要是地點（60 字以內，不能有網址、< > 或 &amp; 這種代碼），不知道就不要寫這一欄');
  const dates = Array.isArray(d.dates) ? d.dates : [];
  if (!dates.length || dates.some((x) => !DATE.test(x) || Number.isNaN(Date.parse(x)))) err('dates 要是每一天的日期，寫成 YYYY-MM-DD');
  else if (dates.some((x, i) => i && x <= dates[i - 1])) err('dates 要照先後排，不能重複');
  const stages = Array.isArray(d.stages) ? d.stages : [];
  if (!stages.length || stages.length > MAX_STAGES || stages.some((x) => !text(x, 40))) err(`stages 要有 1 到 ${MAX_STAGES} 個舞台名稱（每個 40 字以內）`);
  if (new Set(stages.map(same)).size !== stages.length) err('stages 有重複的舞台');
  if (d.minutes !== undefined && !(Number.isInteger(d.minutes) && d.minutes >= 10 && d.minutes <= 180)) err('minutes 要是一場大約幾分鐘（10 到 180），圖上看得出長度就不要寫這一欄');

  const shows = (Array.isArray(d.shows) ? d.shows : []).filter((s, i) => {
    const before = errors.length;
    const bad = (m) => err(`shows 第 ${i + 1} 筆「${s?.name ?? ''}」：${m}`);
    if (!text(s?.name, 80)) bad('name 要有 1 到 80 個字，不能有網址、< > 或 &amp; 這種代碼');
    if (!(Number.isInteger(s?.day) && s.day >= 1 && s.day <= dates.length)) bad(`day 要是 1 到 ${dates.length}`);
    if (!stages.includes(s?.stage)) bad(`stages 裡沒有「${s?.stage}」這個舞台`);
    if (!HHMM.test(s?.start || '') || !HHMM.test(s?.end || '')) bad('start 和 end 要是 HH:MM');
    else if (toMin(s.end) <= toMin(s.start)) bad('結束要晚於開始。這個工具還放不下過半夜的演出：結束寫 23:59，並告訴使用者');
    return errors.length === before;
  });
  if (!shows.length) err('shows 沒有任何演出');

  dates.forEach((date, i) => stages.forEach((stage) => {
    const day = i + 1;
    const list = shows.filter((s) => s.day === day && s.stage === stage).sort((a, b) => toMin(a.start) - toMin(b.start));
    const counted = (Array.isArray(d.counts) ? d.counts : []).find((c) => c?.day === day && c.stage === stage);
    if (!counted) err(`counts 沒有第 ${day} 天「${stage}」的格數（那天沒有演出就寫 0）`);
    else if (counted.n !== list.length) err(`第 ${day} 天「${stage}」：先數到 ${counted.n} 格，但寫了 ${list.length} 場`);
    list.forEach((s, j) => {
      const next = list[j + 1];
      const long = toMin(s.end) - toMin(s.start);
      if (next && toMin(next.start) < toMin(s.end)) err(`第 ${day} 天「${stage}」：「${s.name}」和「${next.name}」時間重疊`);
      if (long < 15 || long > 120) ask.push(`第 ${day} 天「${stage}」「${s.name}」長 ${long} 分鐘，對嗎？`);
      if (next && toMin(next.start) - toMin(s.end) > 120) ask.push(`第 ${day} 天「${stage}」在「${s.name}」之後空了 ${toMin(next.start) - toMin(s.end)} 分鐘，中間有沒有漏掉？`);
    });
  }));

  if (Array.isArray(d.names) && d.names.length) {
    const official = new Map(d.names.map((n) => [same(n), n]));
    const used = new Set();
    for (const s of shows) {
      for (const n of official.has(same(s.name)) ? [s.name] : splitArtists(s.name)) {
        if (!official.has(same(n))) err(`官方名單沒有「${n}」（${at(s)}），看是不是讀錯字`);
        used.add(same(n));
      }
    }
    for (const [k, n] of official) if (!used.has(k)) err(`官方名單有「${n}」，時間表裡沒有`);
  } else ask.push('沒有官方的文字名單可以比對，請對照官方的圖看一次名稱');
  const guessed = shows.filter((s) => s.end_written === false).length;
  if (guessed) ask.push(`${guessed} 場的結束時間圖上沒有寫，是估的`);
  return { errors, ask, shows };
}

// Every cell of both readings, and what each says about it.
export function compareReadings(shows, second) {
  if (!Array.isArray(second) || !second.length) return ['第二次讀的檔案要是一個陣列，一場一筆'];
  const key = (s) => `${s?.day}|${same(s?.stage)}|${s?.start}`;
  const other = new Map(second.map((s) => [key(s), s]));
  const first = new Set(shows.map(key));
  return [
    ...shows.flatMap((s) => {
      const t = other.get(key(s));
      if (!t) return [`${at(s)}：只有第一次讀到`];
      return [
        ...(same(t.name) !== same(s.name) ? [`${at(s)}：兩次讀的名稱不一樣`] : []),
        ...(t.end !== s.end ? [`${at(s)}：兩次讀的結束時間不一樣`] : []),
      ];
    }),
    ...second.filter((t) => !first.has(key(t))).map((t) => `${at(t || {})}：只有第二次讀到`),
  ];
}

// For an AI that has not seen the first reading: a new subagent, or a new conversation with the same pictures.
export function secondReading(d) {
  const pictures = Array.isArray(d.images) && d.images.length ? `（${d.images.join('、')}）` : '';
  return `請把這份音樂祭時間表的圖${pictures}讀成資料，一場一筆，存成 second.json。沒有資料夾可以存，就直接回覆整份 JSON：

[{"day":1,"stage":"舞台名稱","start":"13:00","end":"13:40","name":"圖上的名稱"}]

- 天數：${d.dates.map((x, i) => `${x} 是 day ${i + 1}`).join('，')}。
- 舞台只有這些，照這樣寫：${d.stages.map((s) => `「${s}」`).join('')}。
- 先把圖照舞台切成直條、放大 3 倍，再從放大的圖讀名稱。資料夾裡有 crops/ 就是已經切好的。
- 名稱照圖上一字不差，不要猜成常見的詞。
- ${d.minutes ? `圖上沒寫結束時間，就算 ${d.minutes} 分鐘；下一場更早開始，就演到下一場開始。` : '圖上沒寫結束時間，就看方塊的高度估，取到 10 分鐘。'}
- 只看圖，寫完 second.json 就結束。不要打開 timetable.json，也不要跑 new-event.mjs。`;
}
