// data/codes.json: the permanent number of every set and every guide a backup link can hold (#p2-…, core/app.js). A link in
// someone's notes has only numbers in it, so a number given out once belongs to that id for good: also after the act
// cancelled, and never to another one. { "shows": { "<set id>": <seq> }, "guides": { "<guide id>": <number> } }
export const GUIDE_MAX = 239; // two characters per guide (core/guide.js): number × 16 + steps
export const STEPS_MAX = 15;
const next = (o) => Math.max(-1, ...Object.values(o || {})) + 1;
const guidesOf = (loaded) => loaded.guides?.lessons || [];
const showsOf = (loaded) => (loaded.schedule?.length ? loaded.schedule : loaded.tryout || []);
export const needsCodes = (loaded) => !!loaded.codes || !!loaded.tryout?.length || !!guidesOf(loaded).length;

// The number for a set: its own when it was here before, else the next one nobody ever had.
export const seqFor = (codes, id, inUse = []) => codes?.shows?.[id] ?? Math.max(next(codes?.shows), ...inUse.map((n) => n + 1));

// With the new sets and guides added; nothing already in it changes.
export function withCodes(loaded) {
  const shows = { ...loaded.codes?.shows };
  const guides = { ...loaded.codes?.guides };
  for (const s of showsOf(loaded)) if (!(s.id in shows) && !Object.values(shows).includes(s.seq)) shows[s.id] = s.seq;
  for (const g of guidesOf(loaded)) if (!(g.id in guides)) guides[g.id] = next(guides);
  return { shows, guides };
}

export function checkCodes(loaded, err) {
  if (!needsCodes(loaded)) return;
  const fix = `跑 node scripts/codes.mjs ${loaded.slug || '<活動代號>'} --write`;
  const { codes } = loaded;
  if (!codes) { err(`缺少 data/codes.json（備份連結的永久編號），${fix}`); return; }
  for (const kind of ['shows', 'guides']) {
    const had = new Map();
    for (const [id, n] of Object.entries(codes[kind] || {})) {
      if (!Number.isInteger(n) || n < 0) err(`codes.json ${kind} "${id}"：編號要是 0 以上的整數`);
      if (had.has(n)) err(`codes.json ${kind}："${id}" 和 "${had.get(n)}" 都是 ${n}，編號不能重複`);
      had.set(n, id);
    }
  }
  const owner = (seq) => Object.keys(codes.shows || {}).find((id) => codes.shows[id] === seq);
  for (const s of showsOf(loaded)) {
    const n = codes.shows?.[s.id];
    if (n === s.seq) continue;
    if (n !== undefined) err(`"${s.name || s.id}"：seq 是 ${s.seq}，但 codes.json 記的是 ${n}。備份連結會對錯，改回 ${n}`);
    else if (owner(s.seq)) err(`"${s.name || s.id}"：seq ${s.seq} 是 "${owner(s.seq)}" 用過的（取消了也不能給別人），改用 ${seqFor(codes, s.id)}`);
    else err(`"${s.name || s.id}"：codes.json 還沒有它的編號，${fix}`);
  }
  for (const g of guidesOf(loaded)) {
    const n = codes.guides?.[g.id];
    if (n === undefined) err(`guides.json "${g.name || g.id}"：codes.json 還沒有 "${g.id}" 的編號。新的指南${fix}；改過 id 的要改回原本的`);
    else if (n > GUIDE_MAX) err(`codes.json guides "${g.id}"：編號 ${n} 超過 ${GUIDE_MAX}，備份連結放不下`);
    if (g.route?.length > STEPS_MAX) err(`guides.json "${g.name || g.id}"：最多 ${STEPS_MAX} 步，備份連結放不下`);
  }
}

// What an edit did to numbers already given out. before, after: two versions of codes.json.
export function brokenCodes(before, after) {
  return ['shows', 'guides'].flatMap((kind) => Object.entries(before?.[kind] || {})
    .filter(([id, n]) => after?.[kind]?.[id] !== n)
    .map(([id, n]) => `${kind} "${id}" 原本是 ${n}，現在${after?.[kind]?.[id] === undefined ? '不見了' : `變成 ${after[kind][id]}`}`));
}
