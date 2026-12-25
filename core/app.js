/* festival-planner core: stage × time board, my picks with clashes and backups (備選), lottery,
   long-press artist cards, search, the festival-day "now" line and next-up bar.
   Everything event-specific comes from window.FP_EVENT (built from event.json) and window.FP_DATA
   (data/schedule.json, data/artists.json); scripts/build.mjs puts both in data.js. Plain script, no framework.
   Optional add-ons talk to it through window.FP: pwa.js (website) and cloud.js (Claude artifact). */
(() => {
  const EVT = window.FP_EVENT;
  const DATA = window.FP_DATA;
  const PX = 2; // px per minute
  // event.json "tryout": the acts are announced, their stages, order and times are not. The board works (pick, clash,
  // draw) with a sample layout (data/tryout.json) exactly as it will with the timetable: hours, times and all. What it adds
  // is 暫定 on every stage and 待公布 beside every time, so no picture of it can pass for the festival's timetable.
  const TBC = !!EVT.tryout;
  // event.json features.simple: less on screen, laid out like the lists of a music app. The timetable has when and who,
  // 陣容 who the act is, 我的 when, who and which stage; end time, players and links are in the card.
  const SIMPLE = !!EVT.features?.simple;
  const key = (name) => `fp:${EVT.slug}:${name}`;
  const KEY_HINT = key('hint-seen');
  const KEY_PICKS = key('picks');
  const KEY_VIEW = key('view');
  const KEY_THEME = key('theme');
  const KEY_SEEN = key('seen-link');

  /* ---------- helpers ---------- */
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const span = (s, sep = '–') => `${fmt(s.start)}${sep}${fmt(s.end)}`;
  const fmt = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Sets whose card can play music: a ♫ on the sample layout and in 陣容 (website only, where the players are).
  const hears = (s) => !!(EVT.features?.embeds && EVT.mode !== 'artifact') && [s.name, ...(ARTISTS[s.name]?.members || splitArtists(s.name))].some((n) => Object.keys(ARTISTS[n]?.embeds || {}).length);
  // A stage's name beside a set: 暫定 after it while the festival has not said who plays where.
  const stageName = (st) => esc(st.short) + (TBC ? `<i class="tbd">${t('暫定')}</i>` : '');
  const el = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
  // Language: Chinese unless the visitor picked another one in the header (event.json "languages", core/i18n.js;
  // the choice is remembered, switching reloads the page). Not guessed from the browser: search engines render pages
  // in an English browser, and the page should read to them as the Chinese page it is.
  const LANGS = EVT.languages || ['zh'];
  const KEY_LANG = key('lang');
  const lang = (() => {
    let saved = null;
    try { saved = localStorage.getItem(KEY_LANG); } catch (e) { /* storage unavailable: Chinese */ }
    return LANGS.includes(saved) ? saved : 'zh';
  })();
  const DICT = lang === 'zh' ? null : (window.FP_I18N && window.FP_I18N[lang]) || null;
  // t('中文 {n}', { n }) → the UI string in the current language. Values are inserted as given (escape first for HTML).
  function t(zh, vars) {
    const s = (DICT && DICT[zh]) || zh;
    return vars ? s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? '')) : s;
  }
  // A field also written in the page's language (subtitleEn, bioJa); in Japanese the English one when there is none.
  const OWN = { en: ['En'], ja: ['Ja', 'En'] }[lang] || [];
  const own = (o, k) => OWN.map((x) => o?.[k + x]).find(Boolean) || o?.[k] || '';
  const listSep = lang === 'en' ? ', ' : '、';
  const GUIDE = window.FP_GUIDE?.speak(lang, t) ? window.FP_GUIDE : null; // step-by-step guides to an act, the ones there are in this language (core/guide.js)
  const comma = { zh: '，', en: ', ', ja: '、' }[lang];
  const subtitle = own(EVT, 'subtitle');
  const sourceNote = own(EVT, 'sourceNote');
  const dur = (m) => m >= 60 ? (m % 60 ? t('{h} 小時 {m} 分', { h: Math.floor(m / 60), m: m % 60 }) : t('{h} 小時', { h: m / 60 })) : t('{n} 分', { n: m });
  const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hasBigInt = typeof BigInt === 'function';
  const mmdd = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${m}/${d}`; };

  const DAYS = {};
  const DAY_NUMS = [];
  EVT.days.forEach((d, i) => {
    const n = i + 1;
    const [y, m, dd] = d.date.split('-').map(Number);
    DAYS[n] = {
      label: d.label, date: `${m}/${dd}`, iso: d.date, start: toMin(d.start), end: toMin(d.end),
      dow: ({ en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], ja: [...'日月火水木金土'] }[lang] || [...'日一二三四五六'])[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()],
    };
    DAY_NUMS.push(n);
  });
  const STAGES = EVT.stages.map((s) => {
    const name = lang === 'en' && s.en ? s.en : s.name; // in Japanese the Chinese one, as on the festival's own Japanese page
    const short = lang === 'en' && s.en ? (s.shortEn || s.en) : (s.short || s.name);
    return { id: s.id, name, short, c: `var(--stage-${s.id})`, long: !!s.long || [...name].length > (lang === 'en' ? 10 : 6) };
  });
  const STAGE_AT = new Map(STAGES.map((s, i) => [s.id, i]));
  const ARTISTS = DATA.artists || {};

  // Board order: day, stage, start. Backup links don't depend on it — they use each show's permanent seq.
  const SHOWS = DATA.schedule.map((r) => ({
    id: r.id, seq: r.seq, day: r.day, stage: STAGES[STAGE_AT.get(r.stage)], si: STAGE_AT.get(r.stage),
    start: toMin(r.start), end: toMin(r.end), added: r.added || '', name: r.name, note: own(r, 'note'), noteZh: r.note || '', en: r.en || '', alias: r.alias || '',
    label: lang !== 'zh' && r.en ? r.en : r.name, // what the page shows; name stays the data key
  })).sort((a, b) => a.day - b.day || a.si - b.si || a.start - b.start);
  const BYID = new Map(SHOWS.map((s) => [s.id, s]));
  const overlap = (a, b) => a.day === b.day && a.start < b.end && b.start < a.end;

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage unavailable: picks live for this visit only */ } },
  };

  // The festival's wall clock (EVT.timezone), whatever the phone's own time zone is.
  // ?try (a lineup page's 用〇〇試玩 links a past event this way): the page as before the festival, so nothing on the
  // board has ended and the whole timetable can be tried out. Website only; without it a past event looks ended.
  const TRYING = EVT.mode !== 'artifact' && new URLSearchParams(location.search).has('try');
  function festNow() {
    if (TRYING || TBC) return { iso: '', min: 0 };
    try {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: EVT.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).formatToParts(new Date()).map((x) => [x.type, x.value]));
      return { iso: `${p.year}-${p.month}-${p.day}`, min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
    } catch (e) {
      return { iso: '', min: 0 };
    }
  }

  /* ---------- theme: follow the system unless the header icon picked light or dark ---------- */
  const tr = t;
  const themeMode = () => { const t = root.getAttribute('data-theme'); return t === 'light' || t === 'dark' ? t : 'system'; };
  function setTheme(mode) {
    if (mode === 'light' || mode === 'dark') { root.setAttribute('data-theme', mode); store.set(KEY_THEME, mode); }
    else { root.removeAttribute('data-theme'); store.set(KEY_THEME, 'system'); }
  }
  const savedTheme = store.get(KEY_THEME);
  if (savedTheme === 'light' || savedTheme === 'dark') root.setAttribute('data-theme', savedTheme);
  // The header icon flips light ↔ dark from whatever is showing. Flipping to what the system shows anyway means
  // "follow the system" again, so a later system switch (e.g. dark at night) is followed with no tap.
  const themeBtn = $('themeBtn');
  const systemTheme = () => (window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  const effectiveTheme = () => { const t = themeMode(); return t === 'system' ? systemTheme() : t; };
  function syncThemeBtn() {
    const t = effectiveTheme();
    themeBtn.dataset.mode = t;
    themeBtn.setAttribute('aria-label', t === 'dark' ? tr('切換成淺色模式') : tr('切換成深色模式'));
  }
  themeBtn.addEventListener('click', () => {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    setTheme(next === systemTheme() ? 'system' : next);
    syncThemeBtn();
  });
  try { matchMedia('(prefers-color-scheme: light)').addEventListener('change', syncThemeBtn); } catch (e) { /* old Safari: the button still works */ }
  syncThemeBtn();

  /* ---------- picks: kept on this device ---------- */
  const picks = new Set();
  // When picks clash, the show you decide to go to. Every pick it overlaps becomes 備選 (kept, not removed).
  const prefs = new Set();
  let stamp = 0; // when these picks last changed (ms)
  try {
    const raw = JSON.parse(store.get(KEY_PICKS) || 'null');
    const arr = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.picks) ? raw.picks : []);
    arr.forEach((id) => { if (BYID.has(id)) picks.add(id); });
    // Picks made on the sample layout (tbc) stay when the timetable comes out; what was decided or drawn for its made-up
    // clashes does not.
    if (raw && Array.isArray(raw.prefs) && (TBC || !raw.tbc)) raw.prefs.forEach((id) => { if (picks.has(id)) prefs.add(id); });
    if (raw && typeof raw.t === 'number') stamp = raw.t;
  } catch (e) { /* unreadable copy: start empty */ }
  const savePicks = () => store.set(KEY_PICKS, JSON.stringify({ v: 1, picks: [...picks], prefs: [...prefs], t: stamp, ...(TBC ? { tbc: true } : {}) }));
  // Acts marked 想看 on the lineup page (core/lineup.js) before the timetable was out: their sets join the picks, once.
  // EVT.wants (website only, from data/lineup.json): an act's id → its sets.
  let wantMoved = 0;
  if (EVT.wants && !store.get(key('want-moved'))) {
    let ids = [];
    try { const raw = JSON.parse(store.get(key('want')) || 'null'); if (Array.isArray(raw?.ids)) ids = raw.ids; } catch (e) { /* unreadable: nothing to add */ }
    if (ids.length) {
      for (const id of ids) {
        const add = (EVT.wants[id] || []).filter((sid) => BYID.has(sid) && !picks.has(sid));
        add.forEach(addPick);
        if (add.length) wantMoved += 1;
      }
      if (wantMoved) { stamp = Date.now(); savePicks(); }
      store.set(key('want-moved'), '1');
    }
  }

  const state = { view: 'pick', day: DAY_NUMS[0] };
  try {
    const v = JSON.parse(store.get(KEY_VIEW) || '{}');
    if (v.view === 'mine' || v.view === 'pick' || (v.view === 'acts' && $('actsView'))) state.view = v.view;
    if (DAYS[v.day]) state.day = v.day;
  } catch (e) { /* unreadable view: defaults */ }
  const today = festNow();
  for (const n of DAY_NUMS) if (DAYS[n].iso === today.iso) state.day = n;
  const saveView = () => store.set(KEY_VIEW, JSON.stringify(state));

  function clusters(day) {
    const list = SHOWS.filter((s) => s.day === day && picks.has(s.id))
      .sort((a, b) => a.start - b.start || a.si - b.si);
    const out = [];
    let cur = null;
    let maxEnd = -1;
    for (const s of list) {
      if (cur && s.start < maxEnd) { cur.push(s); maxEnd = Math.max(maxEnd, s.end); }
      else { cur = [s]; out.push(cur); maxEnd = s.end; }
    }
    return out;
  }
  function isAlt(id) {
    if (!picks.has(id) || prefs.has(id)) return false;
    const s = BYID.get(id);
    for (const p of prefs) { if (overlap(s, BYID.get(p))) return true; }
    return false;
  }
  function choose(id) {
    const s = BYID.get(id);
    for (const p of [...prefs]) { if (p !== id && overlap(s, BYID.get(p))) prefs.delete(p); }
    prefs.add(id);
  }
  // A new pick that clashes with a decided show reopens that choice.
  function addPick(id) {
    picks.add(id);
    const s = BYID.get(id);
    for (const p of [...prefs]) { if (p !== id && overlap(s, BYID.get(p))) prefs.delete(p); }
  }
  function cleanPrefs() {
    for (const p of [...prefs]) if (!picks.has(p)) prefs.delete(p);
  }
  // going = picks you'll actually attend; clashing = going picks that still overlap each other.
  function clusterInfo(c) {
    const going = c.filter((s) => !isAlt(s.id));
    const alts = c.filter((s) => isAlt(s.id));
    const clashing = going.filter((s) => going.some((o) => o !== s && overlap(s, o)));
    return { going, alts, clashing };
  }
  const conflictCount = () => DAY_NUMS.reduce((n, d) => n + clusters(d).filter((c) => c.length > 1 && clusterInfo(c).clashing.length).length, 0);

  /* ---------- backup link: #p2-<picks>-<guides>-<check>, as in #p2-7w4g7y8-037v-LxL ---------- */
  // picks: a bit per show at its permanent seq, in base 36. guides: how far each guide was listened to (core/guide.js),
  // 0 for none. check: three characters over the event and both, so a link that lost or changed a character, or that
  // belongs to another event, restores nothing. Links made before 2026-12-25 are #p1-<picks>, without a check.
  // The numbers never change or move to another act: scripts/lib/codes.mjs.
  const B62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function checkOf(body) {
    let h = 0x811c9dc5; // FNV-1a
    for (const ch of `${EVT.slug}:${body}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    return B62[h % 62] + B62[Math.floor(h / 62) % 62] + B62[Math.floor(h / 3844) % 62];
  }
  const guideToken = () => window.FP_GUIDE?.toToken() || '';
  function backupToken() {
    let n = 0n;
    SHOWS.forEach((s) => { if (picks.has(s.id)) n |= 1n << BigInt(s.seq); });
    const body = `${n.toString(36)}-${guideToken() || '0'}`;
    return `p2-${body}-${checkOf(body)}`;
  }
  // { picks, guides } of a link or the text around it; null when it is not whole, not this event's, or holds nothing.
  // Everything is read before anything is stored.
  function readToken(text) {
    const src = String(text || '').slice(0, 5000);
    const host = (EVT.urls.site || '').replace(new RegExp(`${EVT.slug}/$`), '');
    const other = host && src.includes(host) && src.split(host)[1].split(/[/?#\s]/)[0]; // an old link says whose it is only here
    if (!hasBigInt || (other && other !== EVT.slug)) return null;
    const m = /(?:^|[#\s])p2-([0-9a-z]{1,200})-([0-9A-Za-z]{1,600})-([0-9A-Za-z]{3})(?![0-9A-Za-z-])/.exec(src);
    const old = m ? null : /(?:^|[#\s])p1-([0-9a-z]{1,200})(?![0-9A-Za-z-])/.exec(src);
    if (m ? checkOf(`${m[1]}-${m[2]}`) !== m[3] : !old) return null;
    let n = 0n;
    for (const ch of (m || old)[1]) n = n * 36n + BigInt(parseInt(ch, 36));
    const set = new Set(SHOWS.filter((s) => (n >> BigInt(s.seq)) & 1n).map((s) => s.id));
    const guides = window.FP_GUIDE && m && m[2] !== '0' ? m[2] : '';
    return set.size || guides ? { picks: set, guides } : null;
  }
  const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
  // On the website the link points back to this page; inside a Claude artifact, to the artifact.
  const backupBase = () => EVT.mode === 'artifact' ? (EVT.urls.artifact || EVT.urls.site) : location.origin + location.pathname;

  /* ---------- board ---------- */
  const grid = $('grid');
  const board = $('board');
  const blockEls = new Map();
  let nowY = null;
  grid.style.setProperty('--ns', STAGES.length);

  // Chinese, Japanese or Korean in a name: keep its words whole (styles.css .cjk). Not for Thai, which WebKit then
  // can't break between words at all.
  const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
  // A Thai word in a timetable block stays whole and breaks from what follows it: ผ้าอ้อม / 99999. So does a name with a
  // dot inside: 馬克 / SAVAGE.M.
  const blockName = (label) => esc(label).replace(/[\u0e00-\u0e7f]+/g, (w) => `<span class="nb">${w}</span><wbr>`)
    .replace(/[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)+/g, (w) => `<wbr><span class="nb">${w}</span>`)
    .replace(/(\s)(-[A-Z][A-Z ]*-)$/, '$1<span class="nb">$2</span>'); // -BAND SET-
  function renderGrid() {
    const d = DAYS[state.day];
    grid.innerHTML = '';
    blockEls.clear();
    grid.style.setProperty('--H', (d.end - d.start) * PX + 'px');
    grid.style.setProperty('--hour', 60 * PX + 'px');

    grid.append(el('div', 'corner'));
    if (TBC) { // right under the stage names, and stays there with them while the board scrolls
      grid.classList.add('tbc');
      const note = el('p', 'tbc-note');
      note.innerHTML = `<span><b>${t('舞台和時間尚未公布')}</b></span>`;
      grid.append(note);
    }
    for (const st of STAGES) {
      const h = el('div', 'sh' + (st.long ? ' long' : ''));
      h.style.setProperty('--c', st.c);
      h.innerHTML = `<b>${esc(st.name)}</b>${TBC && !SIMPLE ? `<small class="tbd">${t('暫定')}</small>` : ''}`;
      grid.append(h);
    }

    const times = el('div', 'times');
    for (let m = Math.ceil(d.start / 60) * 60; m <= d.end; m += 60) {
      const t = el('span', 'hl');
      const y = (m - d.start) * PX;
      t.textContent = String(m / 60);
      t.style.top = y + 'px';
      if (y === 0) t.classList.add('first');
      if (m === d.end) t.classList.add('last');
      times.append(t);
    }
    grid.append(times);

    for (const st of STAGES) {
      const col = el('div', 'col');
      col.style.setProperty('--c', st.c);
      for (const s of SHOWS) {
        if (s.day !== state.day || s.stage !== st) continue;
        const b = el('button', 'block');
        b.type = 'button';
        b.dataset.id = s.id;
        b.style.top = (s.start - d.start) * PX + 2 + 'px';
        b.style.height = (s.end - s.start) * PX - 4 + 'px';
        b.setAttribute('aria-keyshortcuts', 'Shift+Enter'); // its card (see "the card from the keyboard")
        b.title = `${s.note ? s.note + '｜' : ''}${s.label}　${span(s)}`;
        b.setAttribute('aria-label', TBC ? t('{name}，暫定 {stage}，{start} 到 {end}，待公布', { name: s.label, stage: st.short, start: fmt(s.start), end: fmt(s.end) }) + (hears(s) ? t('，可試聽') : '') : t('{name}，{stage}，{start} 到 {end}', { name: s.label, stage: st.short, start: fmt(s.start), end: fmt(s.end) }));
        b.innerHTML =
          (s.note ? `<span class="nt${CJK.test(s.note) ? ' cjk' : ''}">${esc(s.note)}</span>` : '') +
          (SIMPLE ? `<span class="tm">${fmt(s.start)}</span>` : '') +
          `<span class="nm${s.label.length > 18 ? ' sm' : ''}${CJK.test(s.label) ? ' cjk' : ''}">${blockName(s.label)}</span>` +
          (SIMPLE ? '' : `<span class="tm">${span(s)}</span>${TBC ? `<span class="tba">${t('待公布')}${hears(s) ? ' ♫' : ''}</span>` : ''}`);
        col.append(b);
        blockEls.set(s.id, b);
      }
      grid.append(col);
    }

    placeNowLine();
    refreshMarks();
    refreshBoardStatus();
    updateEdge();
    fitBlocks();
  }

  // A last line of one character (我是機車少／女) or an English word split in two (JABBERLOO／P): read from where
  // each character landed. A single line is never wrong.
  const range = document.createRange();
  function badBreak(el) {
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 16;
    if (el.offsetHeight < lh * 1.5) return false;
    let top = null;
    let prev = null; // the character before, unless a space came between
    let onLast = 0;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3) continue;
      for (let i = 0; i < n.data.length; i++) {
        const ch = n.data[i];
        if (/\s/.test(ch)) { prev = null; continue; }
        range.setStart(n, i);
        range.setEnd(n, i + 1);
        // WebKit gives a character pushed to the next line two boxes, the first an empty one at the end of the line
        // before: the last box is where it is.
        const boxes = range.getClientRects();
        const box = boxes[boxes.length - 1];
        if (!box) continue;
        const y = Math.round(box.top);
        if (top !== null && Math.abs(y - top) > 3) {
          if (prev && /[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(ch)) return true;
          onLast = 0;
        }
        top = y;
        prev = ch;
        onLast++;
      }
    }
    return onLast === 1;
  }

  // Shrink a block's text step by step (fit1…fit4) until it fits — never cut it off. Then, where a name or talk title
  // still breaks badly (see badBreak), make just that text 0.5px smaller at a time — names down to 10px, talk titles
  // to 8px — until it reads well; if it never does, it keeps its size. Runs after layout.
  function fitBlocks() {
    for (const b of blockEls.values()) {
      b.querySelectorAll('.nm, .nt').forEach((x) => { x.style.fontSize = ''; });
      b.classList.remove('fit1', 'fit2', 'fit3', 'fit4', 'fit5', 'fit6');
      const pad = getComputedStyle(b);
      const room = SIMPLE ? parseFloat(pad.paddingTop) + parseFloat(pad.paddingBottom) : 6;
      const fits = () => {
        const kids = [...b.children].filter((c) => !c.classList.contains('hit-tag') && !c.classList.contains('bprog'));
        const used = kids.reduce((n, c) => n + c.getBoundingClientRect().height, 0) + 2 * Math.max(0, kids.length - 1);
        return used <= b.clientHeight - room && kids.every((c) => c.scrollWidth <= c.clientWidth + 1);
      };
      for (let step = 1; step <= 6 && !fits(); step++) b.classList.add(`fit${step}`);
      for (const x of b.querySelectorAll('.nm, .nt')) {
        if (getComputedStyle(x).display === 'none' || !badBreak(x)) continue;
        const min = x.classList.contains('nt') ? 8 : 10;
        let size = parseFloat(getComputedStyle(x).fontSize);
        let bad = true;
        while (bad && size - 0.5 >= min) {
          size -= 0.5;
          x.style.fontSize = `${size}px`;
          bad = badBreak(x);
        }
        if (bad) x.style.fontSize = '';
      }
    }
  }
  try { document.fonts.ready.then(fitBlocks); } catch (e) { /* no font loading API: fitted after the first render */ }
  addEventListener('resize', () => requestAnimationFrame(fitBlocks));

  // An iPhone on its side reports the island's inset on both sides, whichever side it is on. Which way the phone was
  // turned says where it is: data-island="left" or "right" on <html>, for the event's styles to use the other side.
  function markIsland() {
    const o = Number(window.orientation);
    if (o === 90) root.dataset.island = 'left';
    else if (o === -90 || o === 270) root.dataset.island = 'right';
    else delete root.dataset.island;
  }
  markIsland();
  addEventListener('orientationchange', markIsland);
  addEventListener('resize', markIsland);

  // Fade the board's right edge while more stages are off to the right.
  function updateEdge() {
    pickView.classList.toggle('more-right', board.scrollLeft + board.clientWidth < board.scrollWidth - 2);
  }
  board.addEventListener('scroll', updateEdge, { passive: true });
  addEventListener('resize', updateEdge);

  // Festival-day status on the board — ended shows fade, the playing ones get a progress bar.
  function refreshBoardStatus() {
    const now = festNow();
    for (const [id, b] of blockEls) {
      const s = BYID.get(id);
      const st = showStatus(s, now);
      b.classList.toggle('ended', st === 'ended');
      b.classList.toggle('playing', st === 'playing');
      let pb = b.querySelector('.bprog');
      if (st === 'playing') {
        if (!pb) { pb = el('span', 'bprog'); pb.setAttribute('aria-hidden', 'true'); pb.append(el('i')); b.append(pb); }
        pb.firstChild.style.width = Math.min(100, Math.max(0, ((now.min - s.start) / (s.end - s.start)) * 100)) + '%';
      } else if (pb) pb.remove();
    }
  }

  // Red "now" line: only on the festival day that's showing, within the board's hours.
  // Re-placed every minute and whenever the page comes back into view.
  function placeNowLine() {
    const d = DAYS[state.day];
    const now = festNow();
    const show = now.iso === d.iso && now.min >= d.start && now.min <= d.end;
    nowY = show ? (now.min - d.start) * PX : null;
    const lines = grid.querySelectorAll('.nowline');
    let tag = grid.querySelector('.nowtag');
    if (!show) {
      lines.forEach((l) => l.remove());
      if (tag) tag.remove();
      return;
    }
    if (!lines.length) {
      grid.querySelectorAll('.col').forEach((c) => c.append(el('div', 'nowline')));
    }
    if (!tag) {
      tag = el('span', 'nowtag');
      tag.textContent = t('現在');
      const times = grid.querySelector('.times');
      if (times) times.append(tag);
    }
    grid.querySelectorAll('.nowline').forEach((l) => { l.style.top = nowY + 'px'; });
    tag.style.top = nowY + 'px';
  }
  const tick = () => { placeNowLine(); refreshBoardStatus(); refreshStatus(); renderNext(); };
  setInterval(tick, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });

  function refreshMarks() {
    const going = [...picks].filter((id) => !isAlt(id)).map((id) => BYID.get(id));
    for (const [id, b] of blockEls) {
      const s = BYID.get(id);
      const on = picks.has(id);
      const alt = on && isAlt(id);
      let touches = false;
      for (const p of going) { if (p.id !== id && overlap(s, p)) { touches = true; break; } }
      b.classList.toggle('sel', on && !alt);
      b.classList.toggle('alt', alt);
      b.classList.toggle('clash', !on && touches);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      const label = alt ? t('備選') : on && touches ? t(SIMPLE ? '撞場' : '撞') : '';
      let tag = b.querySelector('.hit-tag');
      if (label) {
        if (!tag) { tag = el('span', 'hit-tag'); tag.setAttribute('aria-hidden', 'true'); if (SIMPLE) b.querySelector('.tm').prepend(tag, ' '); else b.append(tag); }
        tag.textContent = label;
        tag.classList.toggle('alt-tag', alt);
      } else if (tag) { if (SIMPLE) b.querySelector('.tm').textContent = fmt(s.start); else tag.remove(); }
    }
  }

  function scrollBoard() {
    board.scrollLeft = 0;
    board.scrollTop = nowY != null ? Math.max(0, nowY - 140) : 0;
  }

  board.addEventListener('click', (e) => {
    const b = e.target.closest('.block');
    if (!b) return;
    if (consumePress()) return; // the release of a long press is not a tap
    const id = b.dataset.id;
    if (picks.has(id)) picks.delete(id);
    else addPick(id);
    commit();
  });

  /* ---------- where the picks are kept (cloud.js may take this over) ---------- */
  const sync = {
    state: 'local',
    text: TBC && EVT.mode === 'artifact' ? t('這是預覽版，選的演出只存在這個瀏覽器裡。') : EVT.mode === 'artifact'
      ? t('選好的演出存在這個瀏覽器裡，換裝置或清除瀏覽資料就會不見。建議複製一份備份連結存著。')
      : t('選好的演出存在這台裝置裡，換手機或清除瀏覽資料就會不見。建議複製一份備份連結存著。'),
  };
  function setSync(s, text) {
    sync.state = s;
    if (text) sync.text = text;
    const n = $('syncNote');
    if (n) { n.dataset.state = s; n.textContent = sync.text; }
  }

  // Replace the picks with a newer copy (from the account or a backup link) without stamping a new time.
  function adopt(list, t, prefList) {
    picks.clear();
    list.forEach((id) => { if (BYID.has(id)) picks.add(id); });
    prefs.clear();
    (Array.isArray(prefList) ? prefList : []).forEach((id) => { if (picks.has(id)) prefs.add(id); });
    stamp = t;
    savePicks();
    refreshMarks();
    updateCounts();
    renderNext();
    if (state.view === 'mine') renderMine();
  }

  /* ---------- my schedule ---------- */
  const mineIn = $('mineIn');

  const OPENS = ' role="button" tabindex="0"'; // a row that opens its card, and holds no button of its own
  function itemHTML(s, opt = {}) {
    const extra = opt.choosable
      ? `<button type="button" class="choose" data-choose="${s.id}">${t('選這場')}</button>`
      : opt.chosen ? `<span class="go-tag">${t('要去')}</span>` : '';
    if (SIMPLE) {
      // opt.radio: one of a clash — 'on' (going), 'off' (not), 'open' (not decided). The whole row chooses.
      const radio = opt.radio ? ` role="radio" tabindex="0" aria-keyshortcuts="Shift+Enter" aria-checked="${opt.radio === 'on'}" data-${opt.radio === 'on' ? 'reopen' : 'choose'}="${s.id}"` : OPENS;
      return `<article class="item${opt.radio === 'off' ? ' off' : ''}" data-id="${s.id}"${radio} style="--c:${s.stage.c}">
      <div class="it"><b>${fmt(s.start)}</b></div>
      <div class="im"><h3>${esc(s.label)}</h3><div class="imeta"><span class="stg">${esc(s.stage.short)}</span><span class="dur">${t('{n} 分鐘', { n: s.end - s.start })}</span></div></div>${opt.radio ? TICK : ''}
    </article>`;
    }
    return `<article class="item${opt.choosable ? ' choosable' : ''}" data-id="${s.id}"${opt.choosable ? ` data-choose="${s.id}"` : OPENS} style="--c:${s.stage.c}">
      <div class="it"><b>${fmt(s.start)}</b><span>${fmt(s.end)}</span>${TBC ? `<span class="it-tbc">${t('待公布')}</span>` : ''}</div>
      <div class="im">
        <div class="imeta"><span class="pill">${stageName(s.stage)}</span><span class="dur">${t('{n} 分', { n: s.end - s.start })}</span>${extra}</div>
        <h3>${esc(s.label)}</h3>
        ${s.note ? `<p class="note">${esc(s.note)}</p>` : ''}
      </div>
    </article>`;
  }

  function altHTML(s) {
    return `<div class="alt-row" data-id="${s.id}" style="--c:${s.stage.c}">
      <button type="button" class="alt-main" data-choose="${s.id}" aria-label="${esc(t('選這場：{name}', { name: s.label }))}">
        <span class="alt-label">${t('備選')}</span>
        ${SIMPLE ? '' : `<span class="alt-time">${span(s)}</span>`}
        <span class="alt-name">${esc(s.label)}</span>
        <span class="alt-act">${t('選這場')}</span>
      </button>
    </div>`;
  }

  function gapHTML(gap) {
    if (SIMPLE && gap < 30 && (TBC || gap > 10)) return ''; // half an hour is a break; a tight change of stage counts once the times are real
    if (gap <= 0) return `<div class="gap tight">${t('無縫接下一場')}</div>`;
    if (gap <= 10) return `<div class="gap tight">${t('{n} 分鐘換場，提早移動', { n: gap })}</div>`;
    return `<div class="gap">${t('空檔 {d}', { d: dur(gap) })}</div>`;
  }

  function renderMine() {
    const out = [];
    const perDay = DAY_NUMS.map((n) => `${DAYS[n].label} ${[...picks].filter((id) => BYID.get(id).day === n).length}`).join('・');
    const k = conflictCount();
    if (SIMPLE) out.push(`<div class="mine-head"><div class="mine-sum"><b>${t('我的')}</b><span${TBC ? ' class="tbc-pill"' : ''}>${TBC ? t('舞台和時間尚未公布') : esc(subtitle)}</span></div></div>`);
    else out.push(`<div class="mine-head"><div class="mine-sum"><b>${t('我的')}</b><span>${t('已選 {n} 組（{days}）', { n: picks.size, days: perDay })}${k ? ` · <button type="button" class="warn">${t('{n} 處撞場', { n: k })}</button>` : ''}</span><span>${esc(subtitle)}</span></div></div>`);
    for (const day of DAY_NUMS) {
      const d = DAYS[day];
      const cl = clusters(day);
      const n = cl.reduce((a, c) => a + c.length, 0);
      if (SIMPLE) out.push(`<section class="mday" id="mday${day}"><h2><span class="dl">${d.date} ${t('星期{d}', { d: d.dow })}</span></h2>`);
      else out.push(`<section class="mday" id="mday${day}"><h2><span class="dl">${d.label}</span><span class="dd">${lang === 'en' ? `${d.dow} ${d.date}` : `${d.date}（${d.dow}）`}</span><span class="dn">${t('{n} 組', { n })}</span></h2>`);
      if (!n) out.push(`<p class="empty">${SIMPLE ? t('還沒選任何演出') : t('這天還沒選。點下方的「{day}」，在時間表上點表演就會加進來。', { day: d.label })}</p>`);
      let prevEnd = null;
      for (const c of cl) {
        const info = clusterInfo(c);
        const span = info.going.length ? info.going : c;
        if (prevEnd !== null) out.push(gapHTML(Math.min(...span.map((s) => s.start)) - prevEnd));
        if (c.length > 1) {
          const open = info.clashing.length > 0;
          if (SIMPLE) {
            const draws = open ? info.clashing : c;
            out.push(`<div class="cluster${open ? '' : ' done'}" role="radiogroup" aria-label="${t('時間撞場')}"><div class="ch"><b>${open ? t('時間撞場，選一組') : t('撞場已決定')}</b><button type="button" class="draw" data-ids="${draws.map((s) => s.id).join(',')}">${open ? t('🎲 抽') : t('🎲 重抽')}</button></div>`
              + c.map((s) => itemHTML(s, { radio: info.alts.includes(s) ? 'off' : info.clashing.includes(s) ? 'open' : 'on' })).join('') + '</div>');
            prevEnd = Math.max(...span.map((s) => s.end));
            continue;
          }
          const head = open
            ? `<div class="ch"><span><b>${t('時間撞場')}</b>${SIMPLE ? '' : t('點選想去的演出，其他會變成備選')}</span><button type="button" class="draw" data-ids="${info.clashing.map((s) => s.id).join(',')}">${t('🎲 抽')}</button></div>`
            : `<div class="ch done"><span><b>${t('已決定')}</b>${SIMPLE ? '' : t('撞場 {all} 選 {going}', { all: c.length, going: info.going.length })}</span><button type="button" class="redo" data-ids="${c.map((s) => s.id).join(',')}">${t('重新選擇')}</button></div>`;
          const cards = info.going.map((s) => itemHTML(s, { choosable: info.clashing.includes(s), chosen: prefs.has(s.id) })).join('');
          out.push(`<div class="cluster${open ? '' : ' done'}">${head}${cards}${info.alts.map(altHTML).join('')}</div>`);
        } else {
          out.push(itemHTML(c[0]));
        }
        prevEnd = Math.max(...span.map((s) => s.end));
      }
      out.push('</section>');
    }
    const actions = [];
    const backup = hasBigInt && !(TBC && EVT.mode === 'artifact'); // a preview has no page a link could go back to
    if ((picks.size || guideToken()) && backup) actions.push(`<button type="button" class="pill-btn" id="backupBtn">${t('複製備份連結')}</button>`);
    if (backup) actions.push(`<button type="button" class="pill-btn quiet" id="importBtn">${t('從備份連結還原')}</button>`);
    if (picks.size) actions.push(`<button type="button" class="pill-btn quiet" id="clearBtn">${t('清除所有選取')}</button>`);
    out.push(`<div class="keep">${SIMPLE ? `<h2>${t('備份')}</h2>` : ''}<p class="sync" id="syncNote" data-state="${sync.state}">${esc(sync.text)}</p>${actions.length ? `<div class="keep-actions">${actions.join('')}</div>` : ''}</div>`);
    out.push(`<p class="src">${esc(sourceNote)}</p>`);
    out.push(`<p class="src src-links"><button type="button" class="about-link" id="guideAgainBtn">${t('再看一次教學')}</button><button type="button" class="about-link" id="aboutBtn">${t('關於・自己做一個')}</button>${EVT.about ? `<button type="button" class="about-link" id="privacyBtn">${t('隱私說明')}</button>` : ''}</p>`);
    const had = mineIn.contains(document.activeElement) && document.activeElement;
    mineIn.innerHTML = out.join('');
    refreshStatus();
    if (had) focusBack(had);
  }

  // Festival-day status in 我的: 演出中 (with progress) and 已結束 (faded). Festival time.
  function showStatus(s, now) {
    const iso = DAYS[s.day].iso;
    if (!now.iso || now.iso < iso) return '';
    if (now.iso > iso || now.min >= s.end) return 'ended';
    return now.min >= s.start ? 'playing' : '';
  }
  function refreshStatus() {
    if (mineView.hidden) return;
    const now = festNow();
    mineIn.querySelectorAll('.item[data-id]').forEach((it) => {
      const s = BYID.get(it.dataset.id);
      const st = showStatus(s, now);
      it.classList.toggle('playing', st === 'playing');
      it.classList.toggle('ended', st === 'ended');
      let tag = it.querySelector('.st');
      if (st) {
        if (!tag) { tag = el('span', 'st'); it.querySelector('.imeta').append(tag); }
        tag.className = 'st ' + (st === 'playing' ? 'live' : 'done');
        tag.textContent = st === 'playing' ? t('演出中') : t('已結束');
      } else if (tag) tag.remove();
      let bar = it.querySelector('.prog');
      if (st === 'playing') {
        if (!bar) { bar = el('div', 'prog'); bar.setAttribute('aria-hidden', 'true'); bar.append(el('i')); it.append(bar); }
        const pct = Math.min(100, Math.max(0, ((now.min - s.start) / (s.end - s.start)) * 100));
        bar.firstChild.style.width = pct + '%';
      } else if (bar) bar.remove();
    });
  }

  let clearTimer = null;
  mineIn.addEventListener('click', (e) => {
    if (consumePress()) return;
    if (e.target.closest('.warn')) {
      const first = mineIn.querySelector('.cluster');
      if (first) first.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
      return;
    }

    const dr = e.target.closest('.draw');
    if (dr) { openLottery(dr.dataset.ids.split(','), dr); return; }
    const rd = e.target.closest('.redo');
    if (rd) {
      rd.dataset.ids.split(',').forEach((id) => prefs.delete(id));
      commit();
      toast(t('已重新打開，點一場要去的'));
      return;
    }
    const again = e.target.closest('[data-reopen]');
    if (again) { prefs.delete(again.dataset.reopen); commit(); return; }
    const plain = e.target.closest('.item[data-id]:not([data-choose])');
    if (plain) { openArtist(plain.dataset.id, plain, false); return; }
    const ch = e.target.closest('[data-choose]');
    if (ch) {
      const s = BYID.get(ch.dataset.choose);
      choose(s.id);
      commit();
      toast(t('要去 {name}，撞到的改成備選', { name: s.label }));
      return;
    }
    const bk = e.target.closest('#backupBtn');
    if (bk) {
      copyText(`${backupBase()}#${backupToken()}`, bk, t('已複製備份連結，貼到備忘錄存著'), t('複製備份連結'), guideToken() ? t('打開這個連結就能還原目前選好的演出，和入坑指南聽到哪裡。') : t('打開這個連結就能還原目前選好的演出。'));
      return;
    }
    const im = e.target.closest('#importBtn');
    if (im) { openImportSheet(im); return; }
    const ab = e.target.closest('#aboutBtn');
    if (ab) { openAboutSheet(ab); return; }
    const pv = e.target.closest('#privacyBtn');
    if (pv) { openPrivacySheet(pv); return; }
    const gb = e.target.closest('#guideAgainBtn');
    if (gb) { startOnboard(gb); return; }
    const cb = e.target.closest('#clearBtn');
    if (cb) {
      if (cb.classList.contains('armed')) {
        clearTimeout(clearTimer);
        picks.clear();
        commit();
        toast(t('已清除所有選取'));
      } else {
        cb.classList.add('armed');
        cb.textContent = t('再按一次確認清除');
        clearTimer = setTimeout(() => { cb.classList.remove('armed'); cb.textContent = t('清除所有選取'); }, 3000);
      }
    }
  });

  mineIn.addEventListener('keydown', (e) => {
    if (!e.target.matches('.item[tabindex]') || e.shiftKey || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    e.target.click();
  });

  /* ---------- views & counts ---------- */
  const pickView = $('pickView');
  const mineView = $('mineView');
  const actsView = $('actsView'); // 陣容: every act, newest first (event.json "tryout" only)
  const dayBtns = DAY_NUMS.map((n) => $('day' + n));

  // The dock's tabs: one per festival day (that day's board) and 我的.
  function markTabs() {
    dayBtns.forEach((b, i) => b.setAttribute('aria-pressed', state.view === 'pick' && DAY_NUMS[i] === state.day ? 'true' : 'false'));
    $('tabMine').setAttribute('aria-pressed', state.view === 'mine' ? 'true' : 'false');
    if (actsView) $('tabActs').setAttribute('aria-pressed', state.view === 'acts' ? 'true' : 'false');
  }

  function setView(v) {
    state.view = v;
    document.querySelector('.app').dataset.view = v;
    pickView.hidden = v !== 'pick';
    mineView.hidden = v !== 'mine';
    if (actsView) actsView.hidden = v !== 'acts';
    markTabs();
    if (v === 'pick') updateEdge();
    if (v === 'mine') renderMine();
    if (v === 'acts') renderActs();
    saveView();
  }

  function setDay(n) {
    const changed = state.day !== n || state.view !== 'pick';
    state.day = n;
    if (state.view !== 'pick') setView('pick');
    markTabs();
    if (changed) { renderGrid(); scrollBoard(); }
    saveView();
  }

  // Count and clashes are the 我的 tab's second line: plain text that always fits, never a floating badge.
  function updateCounts() {
    const k = conflictCount();
    if (SIMPLE) $('mineSub').innerHTML = k ? `<span class="clash">${t('撞 {n}', { n: k })}</span>` : '';
    else $('mineSub').innerHTML = `${t('{n} 組', { n: picks.size })}${k ? ` · <span class="clash">${t('撞 {n}', { n: k })}</span>` : ''}`;
    $('tabMine').setAttribute('aria-label', t('我的，已選 {n} 組', { n: picks.size }) + (k ? t('，{n} 處撞場', { n: k }) : ''));
  }

  // 陣容: every act on the bill, the newest announced first. 想看 adds it to the picks; the name opens its card.
  // features.simple: plus, and a check once picked, in a circle that takes the stage's colour (styles.css .tick).
  const TICK = '<svg class="tick" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="12"/><path class="add" d="M14 9v10M9 14h10"/><path class="yes" d="M8.8 14.4l3.6 3.6 6.8-7.6"/></svg>';
  // An act's intro in the page's language (artists.json "bioEn", "bioJa"), or the Chinese one when there is no other.
  const bioOf = (a) => own(a, 'bio');
  // Text to read, escaped. In Japanese a line may end anywhere, so a short name or title in brackets is kept whole.
  const prose = (s) => (lang === 'ja' ? esc(s).replace(/（[^（）]{1,9}）|「[^「」]{1,9}」|『[^『』]{1,9}』/g, '<span class="whole">$&</span>') : esc(s));
  // Who the act is, in one line: the first sentence of its intro, when there is one in this language.
  const whoIs = (s) => {
    const [mine, end] = [`bio${OWN[0] || ''}`, lang === 'en' ? /\.(?:\s|$)/ : '。'];
    const a = [s.name, ...(ARTISTS[s.name]?.members || splitArtists(s.name))].map((n) => ARTISTS[n]?.[mine]).find(Boolean);
    return a ? a.split(end)[0] : '';
  };
  // The guides to an act (core/guide.js), above the acts: the one being listened to, one not heard yet (another each
  // time 陣容 is opened), and the way to all of them.
  // The name opens the act's card, by a tap or a long press, as in the list below.
  const guideRows = (again) => GUIDE.featured(again).map(({ g, note }) => {
    const show = window.FP.showOf(g.name);
    const who = `<b>${esc(GUIDE.nameOf(g))}</b><small>${prose(note)}</small>`;
    return `<div class="gd-row"${show ? ` data-id="${show.id}"` : ''}>${show ? `<button type="button" class="gd-who">${who}</button>` : `<div class="gd-who">${who}</div>`}${GUIDE.button(g)}</div>`;
  }).join('');
  const guides = () => (GUIDE ? `<section class="gd-in-acts"><div class="gd-top"><h2>${t('入坑指南')}</h2>${GUIDE.count() > 1 ? `<button type="button" class="gd-all" data-guides>${t('全部 {n} 組', { n: GUIDE.count() })}</button>` : ''}</div>
    <div class="gd-rows">${guideRows(true)}</div></section>` : '');
  function refreshGuides(again = false) {
    const box = document.querySelector('.gd-in-acts .gd-rows');
    if (box) box.innerHTML = guideRows(again);
  }
  // Left for another app and opened again later is opening it too: drawn again while nobody looks.
  document.addEventListener('visibilitychange', () => { if (GUIDE && document.hidden && $('gd').hidden) refreshGuides(true); });
  function renderActs() {
    if (lang !== 'zh') { $('actsDisclaimer').textContent = own(EVT.tryout, 'disclaimer'); $('actsSource').textContent = sourceNote; }
    const list = [...SHOWS].sort((a, b) => b.added.localeCompare(a.added) || a.seq - b.seq);
    let day = '';
    $('actsIn').innerHTML = `<div class="acts-head">${SIMPLE ? `<b>${t('陣容')}</b><span>${t('已公布 {n} 組', { n: list.length })}</span>` : `<b>${t('已公布陣容')}</b><span>${t('{n} 場演出・{date} 更新', { n: list.length, date: mmdd(EVT.dataDate) })}</span>`}</div>` + guides()
      + list.map((s) => {
        const head = s.added !== day ? `${day ? '</ul>' : ''}<h2>${t('{date} 公布', { date: mmdd(s.added) })}</h2><ul class="acts-grid">` : '';
        day = s.added;
        const on = picks.has(s.id);
        const en = s.en && lang === 'zh' && !SIMPLE ? `<i>${esc(s.en)}</i>` : '';
        const want = esc(t('想看：{name}', { name: s.label }));
        if (SIMPLE) return `${head}<li class="act" data-id="${s.id}" style="--c:${s.stage.c}"><button type="button" class="act-open"><b>${esc(s.label)}</b>${whoIs(s) ? `<small>${prose(whoIs(s))}</small>` : ''}</button><button type="button" class="act-want" aria-pressed="${on}" aria-label="${want}">${TICK}</button></li>`;
        return `${head}<li class="act" data-id="${s.id}"><button type="button" class="act-open"><b>${esc(s.label)}</b>${en}${hears(s) ? `<small>♫ ${t('可試聽')}</small>` : ''}</button><button type="button" class="act-want" aria-pressed="${on}" aria-label="${want}">${on ? '✓' : '＋'} ${t('想看')}</button></li>`;
      }).join('') + '</ul>';
  }
  if (actsView) {
    actsView.addEventListener('click', (e) => {
      if (consumePress()) return;
      const guide = e.target.closest('[data-guide]');
      if (guide) { GUIDE.open(guide.dataset.guide, { opener: guide }); return; }
      const all = e.target.closest('[data-guides]');
      if (all) { GUIDE.openList({ opener: all }); return; }
      const row = e.target.closest('.gd-row[data-id]');
      if (row) { openArtist(row.dataset.id, row.querySelector('.gd-who'), false); return; }
      const act = e.target.closest('.act');
      if (!act) return;
      const id = act.dataset.id;
      if (!e.target.closest('.act-want')) { openArtist(id, act, false); return; }
      if (picks.has(id)) picks.delete(id); else addPick(id);
      commit();
    });
    $('tabActs').addEventListener('click', () => setView('acts'));
  }
  // Same list, only the marks change: the page keeps its place.
  function refreshActs() {
    if (!actsView || actsView.hidden) return;
    actsView.querySelectorAll('.act').forEach((li) => {
      const on = picks.has(li.dataset.id);
      const b = li.querySelector('.act-want');
      b.setAttribute('aria-pressed', String(on));
      if (!SIMPLE) b.textContent = `${on ? '✓' : '＋'} ${t('想看')}`;
    });
  }

  const commitHooks = [];
  function commit(t) {
    stamp = typeof t === 'number' ? t : Date.now();
    cleanPrefs();
    savePicks();
    refreshMarks();
    updateCounts();
    renderNext();
    if (!lpCard.hidden && lpShowId) renderLpAct();
    if (state.view === 'mine') renderMine();
    refreshActs();
    commitHooks.forEach((fn) => { try { fn(); } catch (e) { console.error('[fp] commit hook failed', e); } });
  }

  $('tabMine').addEventListener('click', () => setView('mine'));
  dayBtns.forEach((b, i) => b.addEventListener('click', () => setDay(DAY_NUMS[i])));

  // Scroll to a show and outline it briefly. Used by search and the next-up bar.
  function flash(node) {
    node.classList.remove('located');
    void node.offsetWidth;
    node.classList.add('located');
    setTimeout(() => node.classList.remove('located'), 1700);
  }
  function locateShow(id) {
    const s = BYID.get(id);
    if (!s) return;
    if (state.view === 'mine') {
      const it = mineIn.querySelector(`[data-id="${id}"]`);
      if (it) {
        it.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
        flash(it);
        focusShow(it);
        return;
      }
      setView('pick');
    }
    if (state.day !== s.day || state.view !== 'pick') setDay(s.day);
    const b = blockEls.get(id);
    if (!b) return;
    const br = board.getBoundingClientRect();
    const r = b.getBoundingClientRect();
    const rail = (grid.querySelector('.times') || { offsetWidth: 48 }).offsetWidth;
    board.scrollBy({
      top: r.top - br.top - (br.height - r.height) / 2,
      left: r.left - br.left - rail - 12,
      behavior: reduceMotion() ? 'auto' : 'smooth',
    });
    flash(b);
    focusShow(b);
  }

  // On festival days, what's playing now and what's next among the shows you're going to.
  const nextBar = $('nextBar');
  function renderNext() {
    const now = festNow();
    const day = DAY_NUMS.find((n) => DAYS[n].iso === now.iso);
    if (!day) { nextBar.hidden = true; nextBar.innerHTML = ''; return; }
    const list = SHOWS.filter((s) => s.day === day && picks.has(s.id) && !isAlt(s.id)).sort((a, b) => a.start - b.start || a.si - b.si);
    const live = list.filter((s) => now.min >= s.start && now.min < s.end);
    const next = list.find((s) => s.start > now.min);
    if (!live.length && !next) { nextBar.hidden = true; nextBar.innerHTML = ''; return; }
    // One capsule, two lines: what's on now, and the next show you're going to. A tap takes you to the next one
    // (you're already at the one playing); with nothing next, to the one playing.
    const lines = [];
    let tight = false;
    if (live.length) {
      const s = live[0];
      lines.push(`<span class="nx-line"><span class="nx-lb">${t('演出中')}</span><span class="pill">${esc(s.stage.short)}</span><span class="nx-name">${esc(s.label)}</span>
        <span class="nx-left">${t('剩 {n} 分', { n: s.end - now.min })}${live.length > 1 ? ` · ${t('+{n} 撞', { n: live.length - 1 })}` : ''}</span></span>`);
    }
    if (next) {
      const left = next.start - now.min;
      const liveEnd = live.length ? Math.max(...live.map((s) => s.end)) : null;
      tight = left <= 10 || (liveEnd !== null && next.start - liveEnd <= 10);
      const nextClash = list.filter((o) => o !== next && o.start > now.min && overlap(o, next)).length;
      lines.push(`<span class="nx-line nx-next"><span class="nx-lb">${t('下一場')}</span><span class="pill" style="--c:${next.stage.c}">${esc(next.stage.short)}</span><span class="nx-name">${esc(next.label)}</span>
        <span class="nx-t">${t('{time} · 還有 {d}', { time: fmt(next.start), d: dur(left) })}</span>${nextClash ? `<span class="nx-warn">${t('撞 {n} 場還沒決定', { n: nextClash })}</span>` : ''}</span>`);
    }
    const go = next || live[0];
    const s0 = live[0];
    const pct = s0 ? ((now.min - s0.start) / (s0.end - s0.start)) * 100 : 0;
    nextBar.innerHTML = `<button type="button" class="nx${live.length ? ' live' : ''}${tight ? ' tight' : ''}${lines.length > 1 ? ' two' : ''}" data-go="${go.id}" style="--c:${(s0 || go).stage.c}">
      <span class="nx-stack">${lines.join('')}</span>
      ${s0 ? `<span class="nx-prog" aria-hidden="true"><i style="width:${pct.toFixed(1)}%"></i></span>` : ''}</button>`;
    nextBar.hidden = false;
  }
  nextBar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (b) locateShow(b.dataset.go);
  });

  // Search by Chinese or English name, plus a "名字相近" row for near misses like ano / ana.
  const norm = (t) => String(t || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[\s·・.,_'’"“”()（）×&!?！？:：、\-–]/g, '');
  let INDEX = null; // built on first search, after every helper it needs exists
  function getIndex() {
    if (!INDEX) {
      INDEX = SHOWS.map((s) => {
        const parts = [s.name, s.en, s.note, s.noteZh, s.alias, ...splitArtists(s.name)];
        return { s, hay: norm(parts.join(' ')), main: norm(s.name), en: norm(s.en) };
      });
    }
    return INDEX;
  }
  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 1) return 2;
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
    }
    return dp[a.length][b.length];
  }
  function mark(text, q) {
    if (!q) return esc(text);
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return esc(text);
    return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
  }
  function spItem(s, raw) {
    const d = DAYS[s.day];
    const tag = !picks.has(s.id) ? '' : isAlt(s.id) ? `<span class="sp-tag">${t('備選')}</span>` : `<span class="sp-tag on">${t('已選')}</span>`;
    const en = s.en && !s.name.toLowerCase().includes(s.en.toLowerCase()) ? `<span class="sp-en">${mark(s.en, raw)}</span>` : '';
    if (SIMPLE) { // the same row as in 我的: who, on which stage, when, and a check once picked
      const on = !picks.has(s.id) ? '' : isAlt(s.id) ? `<span class="sp-tag">${t('備選')}</span>` : `<span class="sp-on">${TICK}<span class="sr-only">${t('已選')}</span></span>`;
      return `<button type="button" class="sp-item" data-loc="${s.id}" style="--c:${s.stage.c}">
        <span class="sp-nm">${mark(s.name, raw)}${en}</span>
        <span class="sp-meta"><span class="stg">${esc(s.stage.short)}</span><span class="dur">${d.date} ${fmt(s.start)}</span></span>${on}</button>`;
    }
    return `<button type="button" class="sp-item" data-loc="${s.id}" style="--c:${s.stage.c}">
      <i></i><span class="sp-nm">${mark(s.name, raw)}${en}</span>
      <span class="sp-meta">${d.label} · <span class="mono">${fmt(s.start)}</span> · ${esc(s.stage.short)}${TBC ? ` · ${t('待公布')}` : ''}${tag}</span></button>`;
  }
  const spRes = $('spRes');
  const spInput = $('spInput');
  let spFirst = null;
  function runSearch() {
    const raw = spInput.value.trim();
    const q = norm(raw);
    spFirst = null;
    if (!q) { spRes.innerHTML = ''; return; } // the placeholder already says what to type
    const hits = getIndex().filter((x) => x.hay.includes(q))
      .map((x) => ({ x, rank: x.main.startsWith(q) || x.en.startsWith(q) ? 0 : x.main.includes(q) || x.en.includes(q) ? 1 : 2 }))
      .sort((a, b) => a.rank - b.rank || a.x.s.day - b.x.s.day || a.x.s.start - b.x.s.start);
    const seen = new Set(hits.map((h) => h.x.s.id));
    const near = q.length >= 3 && /^[a-z0-9]+$/.test(q)
      ? getIndex().filter((x) => !seen.has(x.s.id) && [x.main, x.en].some((n) => n && n.length <= 8 && lev(q, n) === 1))
      : [];
    const out = hits.slice(0, 12).map((h) => spItem(h.x.s, raw));
    if (near.length) out.push(`<p class="sp-sec">${t('名字相近')}</p>`, ...near.slice(0, 4).map((x) => spItem(x.s, '')));
    if (!out.length) out.push(`<p class="sp-hint">${t('找不到「{q}」。試試別的寫法，或用英文名。', { q: esc(raw) })}</p>`);
    spRes.innerHTML = out.join('');
    spFirst = (hits[0] && hits[0].x.s.id) || (near[0] && near[0].s.id) || null;
  }
  const sp = $('sp');
  const spScrim = $('spScrim');
  function openSearch() {
    sp.hidden = false;
    spScrim.hidden = false;
    window.FP_LAYER();
    spInput.value = '';
    runSearch();
    spInput.focus();
  }
  function closeSearch() {
    if (sp.hidden) return;
    sp.hidden = true;
    spScrim.hidden = true;
    spInput.blur();
    window.FP_LAYER();
    focusBack($('searchBtn'));
  }
  $('searchBtn').addEventListener('click', openSearch);
  $('spClose').addEventListener('click', closeSearch);
  spScrim.addEventListener('click', closeSearch);
  spInput.addEventListener('input', runSearch);
  spInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && spFirst) { e.preventDefault(); const id = spFirst; closeSearch(); locateShow(id); }
  });
  spRes.addEventListener('click', (e) => {
    const b = e.target.closest('[data-loc]');
    if (!b) return;
    closeSearch();
    locateShow(b.dataset.loc);
  });

  /* ---------- focus: back to where it was ---------- */
  let byKeys = false; // the keyboard or a finger, whichever was used last
  document.addEventListener('keydown', () => { byKeys = true; }, true);
  document.addEventListener('pointerdown', () => { byKeys = false; }, true);
  const giveFocus = (n, ring = byKeys) => n?.focus({ preventScroll: true, focusVisible: ring }); // after a tap, no ring left on it
  const canFocus = (n) => (n && !n.matches('button, [tabindex]') ? n.querySelector('button, [tabindex]') : n);
  // What opened a layer, or had the focus before 我的 was drawn again. Drawn again since: the same button, or the same
  // show's row. Not there any more: the tab of the page that is showing.
  function focusBack(was) {
    if (!was || was === document.body) return;
    if (document.contains(was)) { giveFocus(canFocus(was)); return; }
    const ids = was.dataset.ids?.split(',') || [was.closest('[data-id]')?.dataset.id];
    const now = (was.id && $(was.id))
      || (was.dataset.ids && [...mineIn.querySelectorAll('[data-ids]')].find((b) => b.dataset.ids.split(',').some((id) => ids.includes(id))))
      || (state.view === 'mine' && ids[0] && mineIn.querySelector(`[data-id="${ids[0]}"]`));
    giveFocus(now ? canFocus(now) : document.querySelector('.dock .tab[aria-pressed="true"]'));
  }
  // A phone counts 前往 on its own keyboard as a key: no ring there.
  const focusShow = (n) => giveFocus(canFocus(n), byKeys && matchMedia('(hover: hover)').matches);

  /* ---------- sheet ---------- */
  const sheet = $('sheet');
  const scrim = $('scrim');
  let lastFocus = null;
  let lot = null;
  let pendingLink = null;
  let spinTimer = null;

  function openSheet(opener) {
    lastFocus = opener || document.activeElement;
    scrim.hidden = false;
    sheet.hidden = false;
    window.FP_LAYER();
    // Focus moves into the sheet without scrolling it: a long sheet (關於) opens at its title, not at its 完成 button.
    const f = sheet.querySelector('.primary') || sheet.querySelector('button');
    if (f) f.focus({ preventScroll: true });
    sheet.scrollTop = 0;
  }
  function closeSheet() {
    endOnboard(); // closing the walkthrough any way (button, the line below it, Esc) counts as seen
    clearTimeout(spinTimer);
    lot = null;
    pendingLink = null;
    sheet.hidden = true;
    scrim.hidden = true;
    sheet.innerHTML = '';
    sheet.style.animation = '';
    window.FP_LAYER();
    focusBack(lastFocus);
    setTimeout(sayWaiting, 0); // after what the button that closed it says
  }
  // A walkthrough card with more to come is left by the line under its buttons only (askLeave), not by a tap beside it.
  const midway = () => !!ob && !ob.again && (!!ob.leaving || !!sheet.querySelector('.ob-later'));
  scrim.addEventListener('click', () => { if (!midway()) closeSheet(); });
  // Pull a sheet down to close it, as on iPhone: from its grab bar, or anywhere while it is scrolled to the top.
  // (Not the walkthrough card, and not while typing.)
  function pullDown(box, can, close) {
    let pull = null;
    box.addEventListener('touchstart', (e) => {
      if (!can() || e.touches.length !== 1 || e.target.closest('textarea, input, iframe')) return;
      if (box.scrollTop > 0 && !e.target.closest('.grab')) return;
      pull = { y: e.touches[0].clientY, dy: 0 };
    }, { passive: true });
    box.addEventListener('touchmove', (e) => {
      if (!pull) return;
      pull.dy = Math.max(0, e.touches[0].clientY - pull.y);
      if (!pull.dy) return;
      if (e.cancelable) e.preventDefault(); // the sheet follows the finger instead of the page bouncing
      box.style.animation = 'none'; // the way it came in would hold it in place
      box.style.transition = 'none';
      box.style.transform = `translateY(${pull.dy}px)`;
    }, { passive: false });
    const endPull = () => {
      if (!pull) return;
      const { dy } = pull;
      pull = null;
      if (!dy) return; // a tap
      const far = dy > 90;
      box.style.transition = 'transform .18s ease-out';
      box.style.transform = far ? 'translateY(100%)' : 'translateY(0)';
      setTimeout(() => { if (far) close(); box.style.transition = ''; box.style.transform = ''; }, far ? 170 : 200);
    };
    box.addEventListener('touchend', endPull);
    box.addEventListener('touchcancel', endPull);
  }
  pullDown(sheet, () => !ob, closeSheet);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('sp').hidden) closeSearch();
    else if (!$('lpCard').hidden) closeArtist();
    else if (midway() && !ob.leaving) askLeave(true);
    else if (!sheet.hidden) closeSheet();
  });

  function openLottery(ids, opener) {
    lot = { ids, win: null, spinning: false };
    const cands = ids.map((id) => BYID.get(id));
    sheet.innerHTML = `<div class="grab"></div>
      <h2 id="sheetTitle">${t('撞團抽籤')}</h2>
      <p class="sub">${t('{n} 組演出撞場，交給命運決定！', { n: cands.length })}</p>
      <div class="cands">${cands.map((s, i) => `<div class="cand" data-i="${i}" style="--c:${s.stage.c}"><span class="pill">${stageName(s.stage)}</span><span class="cn">${esc(s.label)}</span><span class="ct">${span(s)}</span></div>`).join('')}</div>
      <div class="lot-result" id="lotResult" hidden></div>
      <div class="sheet-actions" id="lotActions">
        <button type="button" class="ghost" data-act="close">${t('取消')}</button>
        <button type="button" class="primary" data-act="spin">${t('🎲 抽！')}</button>
      </div>`;
    openSheet(opener);
  }

  function spin() {
    if (!lot || lot.spinning) return;
    if (lot.rigged) { scold(); return; } // the favourite already won: no second draw
    lot.spinning = true;
    lot.win = null;
    const cands = [...sheet.querySelectorAll('.cand')];
    cands.forEach((c) => c.classList.remove('on', 'win', 'lose'));
    $('lotResult').hidden = true;
    $('lotActions').innerHTML = `<button type="button" class="ghost" data-act="close">${t('取消')}</button><button type="button" class="primary" disabled>${t('抽籤中…')}</button>`;
    const n = cands.length;
    // event.json "lottery.favorite": that show always wins the draw (it's a joke the organisers' fans get).
    const fav = EVT.lottery && EVT.lottery.favorite ? lot.ids.findIndex((id) => BYID.get(id).name === EVT.lottery.favorite) : -1;
    const w = fav >= 0 ? fav : Math.floor(Math.random() * n);
    lot.rigged = fav >= 0;
    const total = reduceMotion() ? 0 : n * 4 + w;
    let i = reduceMotion() ? w : 0;
    const step = () => {
      cands.forEach((c, j) => c.classList.toggle('on', j === i % n));
      if (i >= total) { finish(w); return; }
      const t = i / total;
      i += 1;
      spinTimer = setTimeout(step, 50 + Math.pow(t, 3) * 360);
    };
    step();
  }

  function finish(w) {
    if (!lot) return;
    lot.spinning = false;
    lot.win = lot.ids[w];
    const s = BYID.get(lot.win);
    sheet.querySelectorAll('.cand').forEach((c, j) => {
      c.classList.remove('on');
      c.classList.add(j === w ? 'win' : 'lose');
    });
    const r = $('lotResult');
    const L = EVT.lottery || {};
    const caption = lot.rigged ? own(L, 'caption') : '';
    r.innerHTML = `<span>${esc(caption || t('就決定是你了！'))}</span><b>${esc(s.label)}</b><small>${esc(s.stage.short)} · ${span(s)}${TBC ? `<br>${t('示範抽籤，時間表公布後再抽一次')}` : ''}</small>`
      + (lot.rigged && L.emoji && !reduceMotion() ? `<div class="lot-burst" aria-hidden="true">${Array.from({ length: 12 }, (_, k) => `<i style="--a:${k * 30}deg">${esc(L.emoji)}</i>`).join('')}</div>` : '');
    r.hidden = false;
    $('lotActions').innerHTML = `<button type="button" class="ghost" data-act="spin">${t('再抽一次')}</button><button type="button" class="primary" data-act="accept">${t('好👌🏻')}</button>`;
    sheet.querySelector('.primary').focus({ preventScroll: true });
  }

  // Drawing again after the favourite won: a telling-off, and only "accept" left.
  function scold() {
    const L = EVT.lottery || {};
    const r = $('lotResult');
    if (!r.querySelector('.lot-scold')) r.insertAdjacentHTML('beforeend', `<div class="lot-scold">${esc(own(L, 'scold'))}</div>`);
    $('lotActions').innerHTML = `<button type="button" class="primary" data-act="accept">${t('好👌🏻')}</button>`;
    sheet.querySelector('.primary').focus({ preventScroll: true });
  }

  function accept() {
    if (!lot || !lot.win) return;
    const w = BYID.get(lot.win);
    choose(w.id);
    closeSheet();
    commit();
    toast(t('就決定去 {name}，撞到的改成備選', { name: w.label }));
  }

  function openLinkSheet(link) {
    pendingLink = link;
    const set = link.picks;
    const perDay = DAY_NUMS.map((n) => t('{day} {n} 組', { day: DAYS[n].label, n: [...set].filter((id) => BYID.get(id).day === n).length })).join(listSep);
    sheet.innerHTML = `<div class="grab"></div>
      <h2 id="sheetTitle">${t('連結裡有選好的演出')}</h2>
      <p class="sub">${t('連結帶了 {n} 組（{days}），你目前選了 {mine} 組。要換成連結裡的嗎？', { n: set.size, days: perDay, mine: picks.size })}${link.guides ? t('入坑指南聽到哪裡也會一起帶過來。') : ''}</p>
      <div class="sheet-actions">
        <button type="button" class="ghost" data-act="close">${t('保留目前的')}</button>
        <button type="button" class="primary" data-act="use-link">${t('換成連結的')}</button>
      </div>`;
    openSheet();
  }

  // A sheet, not a toast: 可以離線用了 comes at the same moment and would take its place.
  function openBrokenLink() {
    sheet.innerHTML = `<div class="grab"></div>
      <h2 id="sheetTitle">${t('沒有還原')}</h2>
      <p class="sub">${BROKEN()}</p>
      <div class="sheet-actions"><button type="button" class="primary" data-act="close">${t('知道了')}</button></div>`;
    openSheet();
  }
  const BROKEN = () => t('這個連結不完整，或不是這個活動的，所以沒有還原，原本的都還在。請重新複製整段備份連結再貼一次。');

  // Paste a backup link — also how picks move from Safari into the home-screen app, or from the artifact to the website.
  function openImportSheet(opener) {
    sheet.innerHTML = `<div class="grab"></div>
      <h2 id="sheetTitle">${t('從備份連結還原')}</h2>
      <p class="sub">${t('把之前複製的備份連結貼在下面。網站和 Claude artifact 版的連結都可以。')}</p>
      <textarea id="importText" rows="3" placeholder="https://…#p2-…" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
      <p class="sheet-err" id="importErr" hidden></p>
      <div class="sheet-actions">
        <button type="button" class="ghost" data-act="close">${t('取消')}</button>
        <button type="button" class="primary" data-act="import">${t('還原')}</button>
      </div>`;
    openSheet(opener);
    $('importText').focus();
  }
  function runImport() {
    const link = readToken($('importText').value);
    const errEl = $('importErr');
    if (!link) {
      errEl.textContent = BROKEN();
      errEl.hidden = false;
      return;
    }
    closeSheet();
    if (!restore(link)) toast(t('跟目前的一樣，不用還原'));
  }
  // Takes what a link holds, or asks first when it would replace other picks. Guides are only ever added to. False:
  // everything in it is here already. commitAt: see the link in the address, below.
  function restore(link, commitAt) {
    const set = link.picks;
    if (set.size && picks.size && !sameSet(set, picks)) { openLinkSheet(link); return true; }
    const n = picks.size ? 0 : set.size;
    if (n) {
      set.forEach((id) => picks.add(id));
      commit(commitAt);
    }
    const guides = !!link.guides && window.FP_GUIDE.addToken(link.guides);
    if (!n && !guides) return false;
    if (guides && !n && state.view === 'mine') renderMine(); // 複製備份連結 may be new
    toastAfterCard(n && guides ? t('已從連結還原 {n} 組和入坑指南的紀錄', { n }) : n ? t('已從連結還原 {n} 組', { n }) : t('已還原入坑指南的紀錄'));
    return true;
  }

  function openAboutSheet(opener) {
    const repo = EVT.urls.repo;
    const ev = `events/${EVT.slug}`;
    const links = repo ? [
      [`${repo}/tree/main/${ev}`, t('原始碼'), t('這個活動的資料與設定')],
      [`${repo}/blob/main/${ev}/CLAUDE.md`, 'CLAUDE.md', t('交給 Claude 照做的步驟與資料規則')],
      [`${repo}/blob/main/${ev}/artifact/index.html`, t('原始 artifact'), t('單一 HTML，貼給 Claude 發成你自己的')],
    ] : [];
    sheet.innerHTML = `<div class="grab"></div>
      <h2 id="sheetTitle">${t('關於・自己做一個')}</h2>
      ${EVT.header ? `<p class="sub about-when">${esc(EVT.header.date)}・${esc(EVT.header.place)}</p>` : ''}
      <p class="sub">${esc(t('{name} 排團工具。', { name: own(EVT, 'name') }))}${esc(sourceNote)}</p>
      ${links.length ? `<p class="about-p">${t('程式和資料都公開在 GitHub。照著活動資料夾裡的 CLAUDE.md，就能做出你自己的音樂祭版本。')}</p>
      <div class="about-links">${links.map(([href, label, sub]) => `<a href="${esc(href)}" target="_blank" rel="noopener"><b>${esc(label)}</b><span>${esc(sub)}</span></a>`).join('')}</div>` : ''}
      ${EVT.about ? `<p class="about-h">${t('特色')}</p>
      <ul class="about-feats">${EVT.about.features.map((f) => `<li><b>${esc(t(f.title))}</b><span>${esc(t(f.text))}</span></li>`).join('')}</ul>
      <p class="about-h">${t('常見問題')}</p>
      <div class="about-faq">${EVT.about.faq.map((x) => `<h3>${esc(t(x.q))}</h3><p>${esc(t(x.a))}</p>`).join('')}<button type="button" class="about-faq-link" data-act="privacy">${t('隱私說明')}</button></div>` : ''}
      <p class="about-meta" id="aboutMeta">${t('版本 {build}・時間表資料 {date}', { build: esc(EVT.build), date: mmdd(EVT.dataDate) })}</p>
      <div class="sheet-actions"><button type="button" class="primary" data-act="close">${t('完成')}</button></div>`;
    openSheet(opener);
  }

  // 隱私說明 inside the app, like 關於: the privacy page's text (built in, so it opens offline too). In another language,
  // only its English summary. Links go out in a new tab, so the planner stays where it was.
  function openPrivacySheet(opener) {
    const box = el('div', 'pv');
    box.innerHTML = EVT.about.privacyHtml;
    if (lang !== 'zh') {
      const en = box.querySelector('section.en');
      box.innerHTML = '';
      if (en) { en.querySelector('h2')?.remove(); box.append(en); }
    }
    box.querySelectorAll('a[href^="http"]').forEach((a) => { a.target = '_blank'; a.rel = 'noopener'; });
    sheet.innerHTML = `<div class="grab"></div>
      <h2 id="sheetTitle">${t('隱私說明')}</h2>
      ${box.outerHTML}
      <div class="sheet-actions"><button type="button" class="primary" data-act="close">${t('完成')}</button></div>`;
    openSheet(opener);
  }

  // Screen and viewport numbers, for checking layouts on a real phone: tap the version line 5 times.
  let metaTaps = 0;
  function diagnostics() {
    const probe = el('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
    document.body.append(probe);
    const cs = getComputedStyle(probe);
    const vv = window.visualViewport;
    const lines = [
      `build ${EVT.build}`,
      `screen ${screen.width}×${screen.height} @${devicePixelRatio}`,
      `inner ${innerWidth}×${innerHeight}`,
      `client ${root.clientWidth}×${root.clientHeight}`,
      `visual ${vv ? `${Math.round(vv.width)}×${Math.round(vv.height)} +${Math.round(vv.offsetTop)}` : '-'}`,
      `safe-area t${cs.paddingTop} r${cs.paddingRight} b${cs.paddingBottom} l${cs.paddingLeft}`,
      `app ${Math.round(document.querySelector('.app').getBoundingClientRect().height)} dock ${Math.round($('dock').getBoundingClientRect().bottom)}`,
      `standalone ${navigator.standalone === true || matchMedia('(display-mode: standalone)').matches} theme ${themeMode()}`,
      navigator.userAgent.replace(/^Mozilla\/5\.0 /, ''),
    ];
    probe.remove();
    return lines.join('\n');
  }

  sheet.addEventListener('click', (e) => {
    if (e.target.closest('#aboutMeta') && ++metaTaps >= 5) {
      metaTaps = 0;
      const m = $('aboutMeta');
      m.style.whiteSpace = 'pre-wrap';
      m.style.textAlign = 'left';
      m.textContent = diagnostics();
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    if (act === 'close') closeSheet();
    else if (act === 'spin') spin();
    else if (act === 'accept') accept();
    else if (act === 'import') runImport();
    else if (act === 'ob-next' && ob) showStep(ob.i + 1, !e.detail);
    else if (act === 'ob-back' && ob) showStep(ob.i - 1, !e.detail);
    else if (act === 'ob-done') closeSheet();
    else if (act === 'ob-leave' && ob) askLeave(!e.detail);
    else if (act === 'ob-stay' && ob) stay(!e.detail);
    else if (act === 'ob-pic-next') { if (!window.FP_A2HS.turn(sheet, 1)) closeSheet(); }
    else if (act === 'ob-pic-back' && ob) { if (!window.FP_A2HS.turn(sheet, -1)) showStep(ob.i - 1, !e.detail); }
    else if (act === 'privacy') openPrivacySheet();
    else if (act.startsWith('ob-') && ob && ob.steps[ob.i].act) ob.steps[ob.i].act(act, b);
    else if (act === 'use-link' && pendingLink) {
      const { picks: set, guides } = pendingLink;
      closeSheet();
      picks.clear();
      set.forEach((id) => picks.add(id));
      commit();
      if (guides) window.FP_GUIDE.addToken(guides);
      toast(t('已換成連結裡的 {n} 組', { n: set.size }));
    }
  });

  /* ---------- first visit: the walkthrough (the cards of 大港撞團) ---------- */
  // A centred card, one step at a time: long-press for the artist card, 我的 and the map, then (website only,
  // from pwa.js) adding it to the home screen. People who already used the
  // app — picks, or the old one-line hint dismissed — get only the add-on steps that are due (the home-screen step: up
  // to three times a day on a phone). The line under the buttons closes it (a tap beside the card does not);
  // closing it any way counts as seen, and a step counts once it was on screen.
  const KEY_ONBOARD = key('onboard');
  const obAddOns = []; // { id, icon, keep, title(), body(), leave?() → { title, body }, cta?() → { act, label }, act?(name, button), due?(), seen?() }
  let ob = null; // { steps, i, shown, leaving }
  // Short sentences on a card, broken between clauses only.
  const clauses = (s) => esc(s).replace(/[^，、]+[，、]?/g, (c) => `<span class="ob-ph">${c}</span>`);

  // features.simple: the card's second line, on which stage and when.
  const whenLine = (s) => `<p class="lp-when"><span class="stg">${esc(s.stage.short)}</span><span>${span(s, ' – ')}${comma}</span><span>${TBC ? t('待公布') : t('{n} 分鐘', { n: s.end - s.start })}</span></p>`;
  // The example artist card: event.json "onboardExample" (a show id), else the first set with players.
  function exampleShow() {
    return BYID.get(EVT.onboardExample) || SHOWS.find((s) => ARTISTS[s.name]?.embeds) || SHOWS[0];
  }
  const OB_PRESS = {
    id: 'press',
    icon: '👆',
    title: () => t('長按查看表演者資訊'),
    body: () => {
      const s = exampleShow();
      const E = window.FP_EMBED;
      const embeds = ARTISTS[s.name]?.embeds || {};
      const plats = E ? [...new Set(E.platforms.filter((k) => embeds[k]).map((k) => E.label(k)))] : [];
      return `<p class="ob-desc">${TBC && !playable() ? t('長按任一演出，就能看表演者介紹和官方連結。') : t('長按任一演出，就能看表演者介紹、試聽串流音樂。')}</p>
        <div class="ob-mock" aria-hidden="true">
          ${SIMPLE ? `<div class="lp-top" style="--c:${s.stage.c}"><p class="lp-name">${esc(s.label)}</p>${whenLine(s)}</div>` : `<div class="lp-head" style="--c:${s.stage.c}"><span class="pill">${esc(s.stage.short)}</span><span class="lp-time">${span(s, ' – ')}</span><span class="lp-dur">${TBC ? t('待公布') : t('{n} 分鐘', { n: s.end - s.start })}</span></div>
          <p class="lp-name">${esc(s.label)}</p>`}
          ${plats.length > 1 ? `<div class="emb-seg ob-seg">${plats.map((p, i) => `<button type="button" tabindex="-1" aria-selected="${i === 0}">${esc(p)}</button>`).join('')}</div>` : ''}
          ${playable() ? `<button type="button" class="ob-player ob-play" data-act="ob-play">▶ ${t('點一下試聽')}</button><div class="lp-embed ob-embed" hidden></div>` : TBC ? '' : `<div class="ob-player">♫ ${t('串流音樂預覽')}</div>`}
        </div>`;
    },
    // The real player, only once tapped: nothing from YouTube, Spotify or Apple loads before that (see 隱私說明).
    act: (name, b) => {
      if (name !== 'ob-play') return;
      const s = exampleShow();
      const box = sheet.querySelector('.ob-embed');
      if (window.FP_EMBED.render(box, ARTISTS[s.name].embeds, { dark: effectiveTheme() === 'dark', label: t })) {
        b.remove();
        sheet.querySelector('.ob-seg')?.remove(); // the player brings its own switcher
      } else {
        b.textContent = t('沒有網路，暫時沒辦法試聽');
      }
    },
  };
  // A real player can load here: the website with players on, and an example with one.
  function playable() {
    return !!(EVT.features && EVT.features.embeds && EVT.mode !== 'artifact' && window.FP_EMBED && ARTISTS[exampleShow().name]?.embeds);
  }
  // First card on the sample layout: what is announced (the acts) and what is not (stages, order, times). Everyone sees
  // it once, also people who already have picks (their 想看 from the lineup page).
  const KEY_OB_TBC = key('onboard-tbc');
  const OB_TBC = {
    id: 'tbc',
    icon: '🎲',
    title: () => t('先玩玩看怎麼排'),
    body: () => `<p class="ob-desc">${clauses(t('舞台和時間還沒公布，先用 {year} 年的當示範。', { year: EVT.tryout.stagesFrom }))}</p><p class="ob-desc">${clauses(t('點一下演出就加入，公布後會換成官方時間。'))}</p>`,
    seen: () => store.set(KEY_OB_TBC, '1'),
  };
  const OB_MINE = {
    id: 'mine',
    icon: '🗺️',
    title: () => t('行程、時刻表與地圖'),
    body: () => `<p class="ob-desc">${t('切換「我的」看已選的演出和撞場，撞在一起可以抽籤決定。')}${$('mapBtn') ? t(window.FP_VENUE?.images?.length || window.FP_VENUE?.pending ? '下方的地圖按鈕可以看場地圖。' : '下方的 i 按鈕可以導航到舞台，也有官網的地圖和時間表連結。') : ''}${hasBigInt ? t('換手機前，到「我的」按「複製備份連結」就能搬過去。') : ''}</p>`,
  };

  function showStep(i, byKey) { // byKey: Enter or space pressed the button (a click without a pointer)
    if (!ob || i < 0 || i >= ob.steps.length) return;
    ob.i = i;
    ob.shown.add(i);
    const { steps } = ob;
    const step = steps[i];
    const last = i === steps.length - 1;
    const cta = last && step.cta ? step.cta() : null; // e.g. 安裝, when the browser offers it
    const one = steps.length === 1;
    // The big button only ever goes on: to the next card, or through the pictures to follow (Safari's steps, core/pwa.js),
    // one at a time. The way out is a quiet line below it: as a button, it was pressed by mistake and nothing was read.
    const pics = last && !cta && !!step.pictures;
    const left = one && !pics ? null : [pics ? 'ob-pic-back' : 'ob-back', t('上一步')];
    const right = pics ? ['ob-pic-next', t('下一步')] : cta ? [cta.act, cta.label] : !last ? ['ob-next', t('下一步')] : one ? ['ob-done', SIMPLE ? t('知道了') : '👌', t('知道了')] : ['ob-done', t('開始使用')];
    const later = pics || cta ? t('先不加，直接使用') : !last ? t('先不看，直接使用') : '';
    sheet.innerHTML = `<div class="ob" data-step="${esc(step.id)}">
        <div class="ob-icon" aria-hidden="true">${step.icon || ''}</div>
        <h2 id="sheetTitle">${esc(step.title())}</h2>
        <div class="ob-body">${step.body()}</div>
      </div>
      ${steps.length > 1 && !pics ? `<div class="ob-dots" role="img" aria-label="${esc(t('第 {i} 步，共 {n} 步', { i: i + 1, n: steps.length }))}">${steps.map((_, j) => `<i${j === i ? ' class="on"' : ''}></i>`).join('')}</div>` : ''}
      <div class="sheet-actions">${left ? `<button type="button" class="ghost" data-act="${left[0]}"${i ? '' : ' disabled'}>${esc(left[1])}</button>` : ''}<button type="button" class="primary" data-act="${esc(right[0])}"${right[2] ? ` aria-label="${esc(right[2])}"` : ''}>${esc(right[1])}</button>${later ? `<button type="button" class="ob-later" data-act="${ob.again ? 'ob-done' : 'ob-leave'}">${later}</button>` : ''}</div>`;
    sheet.scrollTop = 0;
    if (!sheet.hidden) (byKey ? sheet.querySelector('.primary') : sheet).focus({ preventScroll: true }); // after a tap, no button wears a focus ring
  }

  // The line under the buttons asks first: these cards do not come back by themselves. A step may say something else
  // (leave: the Home Screen one).
  function askLeave(byKey) {
    const say = ob.steps[ob.i].leave?.() || { title: t('不看了嗎🥹'), body: t('之後想看，在「我的」最下面點「再看一次教學」。') };
    ob.leaving = { at: sheet.querySelector('.a2hs-track')?.scrollLeft || 0 };
    sheet.innerHTML = `<div class="ob" data-step="leave">
        <h2 id="sheetTitle">${esc(say.title)}</h2>
        <div class="ob-body"><p class="ob-desc">${clauses(say.body)}</p></div>
      </div>
      <div class="sheet-actions"><button type="button" class="ghost" data-act="ob-done">${t('直接使用')}</button><button type="button" class="primary" data-act="ob-stay">${t('繼續看')}</button></div>`;
    (byKey ? sheet.querySelector('.primary') : sheet).focus({ preventScroll: true });
  }
  function stay(byKey) {
    const { at } = ob.leaving;
    ob.leaving = null;
    showStep(ob.i, byKey);
    const tr = sheet.querySelector('.a2hs-track');
    if (tr) tr.scrollLeft = at; // the picture it was on
  }
  // The pictures moved (core/a2hs.js), by the buttons or a swipe.
  sheet.addEventListener('a2hs', (e) => {
    const [back, next] = ['ob-pic-back', 'ob-pic-next'].map((a) => sheet.querySelector(`[data-act="${a}"]`));
    if (!ob || !next) return;
    back.disabled = e.detail.first && ob.i === 0;
    next.textContent = e.detail.last ? t('知道了') : t('下一步');
  });

  // again: 再看一次教學 on 我的 was pressed. Then every card, whatever was seen before; it counts for nothing, and is left
  // without a question.
  function startOnboard(again) {
    if (!sheet.hidden) return; // a backup link's question is open: next time
    const returning = !!(store.get(KEY_ONBOARD) || store.get(KEY_HINT) || picks.size);
    const steps = [...(TBC && (again || !store.get(KEY_OB_TBC)) ? [OB_TBC] : []), ...(returning && !again ? [] : [OB_PRESS, ...(TBC ? [] : [OB_MINE])]), ...obAddOns.filter((st) => again || !st.due || st.due())];
    if (!steps.length) return;
    ob = { steps, i: 0, shown: new Set(), again: !!again };
    sheet.classList.add('ob-card');
    scrim.classList.add('ob-scrim');
    showStep(0);
    openSheet(again);
    // Nobody has touched the page yet: focus the card itself, so no button wears a focus ring on arrival.
    sheet.focus({ preventScroll: true });
  }

  function endOnboard() {
    if (!ob) return;
    const o = ob;
    ob = null;
    sheet.classList.remove('ob-card');
    scrim.classList.remove('ob-scrim');
    store.set(KEY_ONBOARD, '1');
    store.set(KEY_HINT, '1');
    if (!o.again) o.steps.forEach((st, j) => { if (o.shown.has(j) && st.seen) st.seen(); });
  }

  /* ---------- copy (used by the backup link) ---------- */
  function openCopySheet(text, opener, title, sub) {
    sheet.innerHTML = `<div class="grab"></div>
      <h2 id="sheetTitle">${esc(title)}</h2>
      <p class="sub">${esc(t('{sub} 沒辦法自動複製，請長按下面的文字全選後複製。', { sub }))}</p>
      <textarea id="copyText" readonly rows="8">${esc(text)}</textarea>
      <div class="sheet-actions"><button type="button" class="primary" data-act="close">${t('完成')}</button></div>`;
    openSheet(opener);
    const ta = $('copyText');
    ta.focus();
    ta.select();
  }

  function copyText(text, opener, okMsg, title, sub) {
    try {
      navigator.clipboard.writeText(text).then(
        () => toast(okMsg),
        () => openCopySheet(text, opener, title, sub)
      );
    } catch (err) {
      openCopySheet(text, opener, title, sub);
    }
  }

  /* ---------- toast ---------- */
  const toastEl = $('toast');
  let toastTimer = null;
  function toast(msg, ms = 2400) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
  }
  // What the page says on its own as it opens: not over a card (it would lie on its buttons), but right after the card
  // is closed, one at a time. Whether a card comes at all is known once the walkthrough had its turn (opened).
  const waiting = [];
  let opened = false;
  function toastAfterCard(msg, ms) {
    if (opened && sheet.hidden) toast(msg, ms); else waiting.push([msg, ms]);
  }
  function sayWaiting() {
    if (!opened || !waiting.length || !sheet.hidden) return; // closing the card comes back here
    if (toastEl.classList.contains('show')) setTimeout(sayWaiting, 400); else { toast(...waiting.shift()); sayWaiting(); }
  }

  /* ---------- long press → artist card ---------- */
  const LP_MS = 450;
  // fired: when a long press opened a card (ms). Its release click is ignored — but only right after it, so a
  // release that never reaches the board (it landed elsewhere) can't swallow the next real tap.
  const press = { timer: null, vis: null, x: 0, y: 0, el: null, fired: 0, type: '' };
  const lpCard = $('lpCard');
  const lpBackdrop = $('lpBackdrop');
  let lpArtists = [];
  let lpOpener = null;
  let lpHold = false;
  let lpCloseTimer = null;
  let lpShowId = null;
  let lpBillName = '';

  const PLATFORMS = [
    { key: 'spotify', label: 'Spotify' },
    { key: 'apple', label: 'Apple Music' },
    { key: 'youtube', label: 'YouTube' },
  ];
  // The links a festival's lineup page lists for an act (data/lineup.json), when the event has no platform links.
  const SOCIAL = [{ key: 'instagram', label: 'IG', name: 'Instagram' }, { key: 'facebook', label: 'Facebook' }, { key: 'x', label: 'X' }, { key: 'official', label: t('官方網站') }];
  // Which link button a player in the card stands in for (core/embed.js keys → artists.json "links" keys).
  const EMBED_LINK = { spotify: 'spotify', spotifyTrack: 'spotify', appleMusic: 'apple', appleMusicSong: 'apple', youtube: 'youtube' };
  // "A ft. B" and "A × B" are separate artists; scripts/validate.mjs splits the same way.
  function splitArtists(name) { return name.split(/\s+(?:ft\.|×)\s+/).map((a) => a.trim()).filter(Boolean); }

  function renderPlat(i, dry) {
    const a = lpArtists[i];
    const entry = ARTISTS[a] || {};
    renderBio(a); // first: side by side it takes half the card, and the players' heights depend on the width left
    // Players inside the card (website, events with features.embeds); otherwise plain links to the artist pages.
    const embedded = !!(EVT.features && EVT.features.embeds && EVT.mode !== 'artifact' && window.FP_EMBED && entry.embeds)
      && window.FP_EMBED.render($('lpEmbed'), entry.embeds, { dark: effectiveTheme() === 'dark', label: t, dry });
    if (!embedded && $('lpEmbed')) { $('lpEmbed').hidden = true; $('lpEmbed').innerHTML = ''; }
    // A platform with a player in the card needs no link button; one without a player keeps its link.
    const played = new Set(embedded ? Object.keys(entry.embeds).map((k) => EMBED_LINK[k]).filter(Boolean) : []);
    const links = { ...entry.links, ...entry.social };
    // Two blocks: where to listen (the players, or links when there are none) and where to follow the act.
    const fillLinks = (box, list) => {
      const avail = list.filter((p) => !played.has(p.key) && /^https:\/\//.test(links[p.key] || ''));
      const named = (p) => (SIMPLE ? ` aria-label="${p.name || p.label}">${window.FP_GLYPH(p.key)}` : `>${p.label}`);
      box.innerHTML = avail.map((p) => `<a href="${esc(links[p.key])}" target="_blank" rel="noopener"${named(p)}</a>`).join('');
      box.classList.toggle('icons', SIMPLE);
      box.hidden = !avail.length;
      return avail.length > 0;
    };
    // features.simple: one row of icons, wherever they lead.
    const listens = fillLinks($('lpPlat'), SIMPLE ? [] : PLATFORMS) || embedded;
    const follows = fillLinks($('lpSocial'), SIMPLE ? [...PLATFORMS, ...SOCIAL] : SOCIAL);
    $('lpListenHead').hidden = !(listens && follows); // one block alone needs no name
    $('lpSocialHead').hidden = !(listens && follows);
    lpCard.querySelectorAll('[data-lp-tab]').forEach((b) => b.setAttribute('aria-selected', String(Number(b.dataset.lpTab) === i)));
  }

  // Nothing in the open card jumps when another act of the billing is chosen: it opens as tall as its tallest act needs,
  // and scrolls as far (--tall, a strut in .lp-main).
  let lpHeld = false;
  function holdCard() {
    freeCard();
    if (!lpArtists.length) return;
    const main = lpCard.querySelector('.lp-main');
    let tall = 0;
    let far = 0;
    lpArtists.forEach((a, i) => {
      renderPlat(i, true);
      tall = Math.max(tall, parseFloat(getComputedStyle(lpCard).height));
      roomForPlayers();
      far = Math.max(far, scroller().scrollHeight);
    });
    lpCard.style.minHeight = `${tall}px`;
    main.style.setProperty('--tall', `${far}px`);
    lpHeld = true;
  }
  function showPlat(i) { renderPlat(i); roomForPlayers(); }
  const scroller = () => { const main = lpCard.querySelector('.lp-main'); return getComputedStyle(main).display === 'contents' ? lpCard : main; };
  // Room kept for the tallest player must not be what makes a card scroll that would fit without it (an iPhone Duo open).
  function roomForPlayers() {
    const box = $('lpEmbed');
    const s = scroller();
    if (!box || !box.style.minHeight || s.scrollHeight <= s.clientHeight + 1) return;
    const kept = box.style.minHeight;
    box.style.minHeight = '';
    if (s.scrollHeight > s.clientHeight + 1) box.style.minHeight = kept;
  }
  function freeCard() {
    lpHeld = false;
    lpCard.style.minHeight = '';
    lpCard.querySelector('.lp-main')?.style.removeProperty('--tall');
  }
  // Turned or resized: the kept heights belong to the old width. The player goes on playing.
  addEventListener('resize', () => {
    if (lpCard.hidden) return;
    freeCard();
    $('lpAct').style.minHeight = '';
    if ($('lpEmbed') && window.FP_EMBED) window.FP_EMBED.steady($('lpEmbed'));
  });

  // A member without an intro of their own shows the billing's intro (official intros are often per billing).
  function renderBio(name) {
    const box = $('lpBio');
    if (!box) return;
    const a = ARTISTS[name] && ARTISTS[name].bio ? ARTISTS[name] : ARTISTS[lpBillName];
    box.hidden = false;
    // 不認識？: the step-by-step guide to this act, where there is one (core/guide.js). Once gone through
    // it is no longer offered here; 入坑指南 in 陣容 still has it.
    const guide = GUIDE && (GUIDE.of(name) || GUIDE.of(lpBillName));
    const more = guide && !GUIDE.finished(guide) ? GUIDE.button(guide) : '';
    if (!a || !a.bio) { box.innerHTML = `<p class="lp-none">${t('目前沒有找到可靠的介紹資料。')}</p>${more}`; return; }
    const srcs = sourceLinks(a.sources || []);
    box.innerHTML = `${bioOf(a).split('\n').map((line) => `<p>${prose(line)}</p>`).join('')}${srcs ? `<div class="lp-src">${t('資料來源：')}${srcs}</div>` : ''}${more}`;
  }
  // A site's name; several pages of one site: its name once, then a link to each (頁面 1、頁面 2).
  function sourceLinks(urls) {
    const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
    const link = (u, text) => `<a href="${esc(u)}" target="_blank" rel="noopener">${text}</a>`;
    const [open, shut] = lang === 'en' ? [' (', ')'] : ['（', '）'];
    return [...new Set(urls.map(hostOf).filter(Boolean))].map((h) => {
      const pages = urls.filter((u) => hostOf(u) === h);
      if (pages.length === 1) return link(pages[0], esc(h));
      return `${esc(h)}${open}${pages.map((u, i) => link(u, t('頁面 {n}', { n: i + 1 }))).join(listSep)}${shut}`;
    }).join(listSep);
  }

  function openArtist(id, opener, holding) {
    const s = BYID.get(id);
    if (!s) return;
    clearTimeout(lpCloseTimer);
    lpOpener = opener || null;
    // Who the card covers: the billing's own members list, the whole billing when it has data of its own, nothing for
    // a talk without data, otherwise "A ft. B" / "A × B" split into artists.
    const own = ARTISTS[s.name];
    const hasData = (a) => !!a && (!!a.bio || !!(a.embeds && Object.keys(a.embeds).length) || !!(a.links && Object.keys(a.links).length) || !!a.social);
    lpArtists = own?.members?.length ? own.members : hasData(own) ? [s.name] : s.note ? [] : splitArtists(s.name);
    lpBillName = s.name;
    const tabs = lpArtists.length > 1
      ? `<div class="lp-tabs" role="tablist" aria-label="${t('演出者')}">${lpArtists.map((a, i) => `<button type="button" role="tab" data-lp-tab="${i}" aria-selected="${i === 0}">${esc((lang !== 'zh' && ARTISTS[a]?.en) || a)}</button>`).join('')}</div>`
      : '';
    // .lp-main holds everything but the intro: one column on a phone, the left of two on a wide, short screen.
    // features.simple: the name, the stage and time, and what to press, together at the top (.lp-top); the way out first.
    const close = `<button type="button" class="sr-only" data-lp="close">${t('關閉')}</button>`;
    lpCard.innerHTML = `<div class="lp-main">
      ${SIMPLE ? `<div class="lp-top" style="--c:${s.stage.c}">${close}<h2 class="lp-name${s.label.length > 12 ? ' long' : ''}" id="lpName">${esc(s.label)}</h2>
        ${whenLine(s)}
        <div class="lp-act" id="lpAct"></div></div>` : `<div class="lp-head" style="--c:${s.stage.c}">
        <span class="pill">${esc(s.stage.short)}</span>
        <span class="lp-time">${span(s, ' – ')}</span>
        <span class="lp-dur">${TBC ? t('待公布') : t('{n} 分鐘', { n: s.end - s.start })}</span>
        ${close}
      </div>
      <h2 class="lp-name" id="lpName">${esc(s.label)}</h2>
      ${s.note ? `<p class="lp-note">${esc(s.note)}</p>` : ''}
      <div class="lp-act" id="lpAct"></div>`}
      ${lpArtists.length ? `${tabs}<h3 class="lp-sec" id="lpListenHead" hidden>${t('串流')}</h3><div class="lp-embed" id="lpEmbed" hidden></div><div class="lp-plat" id="lpPlat"></div>
      <h3 class="lp-sec" id="lpSocialHead" hidden>${t('社群與官網')}</h3><div class="lp-plat" id="lpSocial" hidden></div>` : ''}
      </div><div class="lp-bio" id="lpBio" hidden></div>`;
    lpShowId = s.id;
    lpBackdrop.hidden = false;
    lpCard.hidden = false; // shown first: the heights below are measured
    renderLpAct();
    holdCard();
    if (lpArtists.length) showPlat(0);
    else renderBio(s.name);
    lpBackdrop.classList.remove('out');
    lpCard.classList.remove('out');
    // While the finger that opened the card is still down, let its release fall through
    // so it can't hit a link or the backdrop by accident.
    lpHold = !!holding;
    const pe = holding ? 'none' : '';
    lpBackdrop.style.pointerEvents = pe;
    lpCard.style.pointerEvents = pe;
    if (holding) setTimeout(releaseHold, 1500);
    lpCard.setAttribute('tabindex', '-1');
    if (!holding) window.FP_LAYER(); // held: once the finger is up (releaseHold)
    lpCard.focus({ preventScroll: true });
  }

  // Add, decide or switch a clash straight from the card.
  function renderLpAct() {
    const box = $('lpAct');
    const s = BYID.get(lpShowId);
    if (!box || !s) return;
    const on = picks.has(s.id);
    const alt = on && isAlt(s.id);
    const others = [...picks].filter((id) => id !== s.id && !isAlt(id)).map((id) => BYID.get(id)).filter((o) => overlap(o, s));
    const names = (list) => list.map((o, i) => `<span class="one">${fmt(o.start)} ${esc(o.label)}${i < list.length - 1 ? listSep.trim() : ''}</span>`).join(lang === 'en' ? ' ' : ''); // .one: a line ends between two acts, not inside a time
    const btn = (act, label, cls) => `<button type="button" class="${cls}" data-lp-act="${act}">${label}</button>`;
    let html;
    // features.simple: the card only adds and removes. It says when a set clashes; which one to go to is settled in 我的.
    const pick = SIMPLE ? '' : btn('choose', t('選這場'), 'primary');
    if (!on && others.length) {
      html = `<div class="lp-warn"><b>${t('時間撞場')}</b>${t('你選了 {list}', { list: names(others) })}</div>
        <div class="lp-btns">${SIMPLE ? btn('add', t('加入我的'), 'primary') : btn('add', t('也加入，之後再選'), 'ghost') + btn('choose-add', t('選這場'), 'primary')}</div>`;
    } else if (!on) {
      html = `<div class="lp-btns">${btn('add', t(SIMPLE ? '加入我的' : '聽這個'), 'primary')}</div>`;
    } else if (alt) {
      const chosen = [...prefs].map((id) => BYID.get(id)).filter((p) => overlap(p, s));
      html = `<div class="lp-state">${t('目前是備選，要去的是 {list}', { list: names(chosen) })}</div>
        <div class="lp-btns">${btn('remove', t('移除'), 'ghost')}${pick}</div>`;
    } else if (others.length) {
      html = `<div class="lp-warn">${SIMPLE ? `<b>${t('時間撞場')}</b>${t('你選了 {list}', { list: names(others) })}` : `<b>${t('時間撞場，還沒決定')}</b>${t('同時選了 {list}', { list: names(others) })}`}</div>
        <div class="lp-btns">${btn('remove', t('移除'), 'ghost')}${pick}</div>`;
    } else {
      // In the picks, nothing to decide: the 移除 button says it all (a decided clash still says so).
      html = `${prefs.has(s.id) ? `<div class="lp-state"><span class="go">${t('要去')}</span>${t('撞場已決定')}</div>` : ''}
        <div class="lp-btns">${btn('remove', t('移除'), 'ghost')}</div>`;
    }
    const tall = () => parseFloat(getComputedStyle(box).height) || 0; // to the fraction, and not scaled by the way the card comes in
    const before = tall();
    const had = box.contains(document.activeElement);
    box.innerHTML = html;
    if (had) giveFocus(box.querySelector('.primary, button')); // 加入我的 became 移除, or the other way round
    box.style.minHeight = `${Math.max(before, tall())}px`; // a shorter state leaves the buttons and what follows in place
  }
  function lpAct(act) {
    const s = BYID.get(lpShowId);
    if (!s) return;
    if (act === 'add') setPick(s.id, true);
    else if (act === 'choose-add') { addPick(s.id); choose(s.id); commit(); toast(t('要去 {name}，撞到的改成備選', { name: s.label })); }
    else if (act === 'choose') { choose(s.id); commit(); toast(t('要去 {name}，撞到的改成備選', { name: s.label })); }
    else if (act === 'remove') setPick(s.id, false);
  }
  function setPick(id, on) {
    if (on) addPick(id); else picks.delete(id);
    commit();
    toast(t(on ? (SIMPLE ? 'Gogogo！已加入 {name}' : '已加入 {name}') : '已移除 {name}', { name: BYID.get(id).label }));
  }

  function releaseHold() {
    if (!lpHold) return;
    lpHold = false;
    setTimeout(() => { lpBackdrop.style.pointerEvents = ''; lpCard.style.pointerEvents = ''; window.FP_LAYER(); }, 80);
  }
  document.addEventListener('pointerup', releaseHold, true);
  document.addEventListener('pointercancel', releaseHold, true);

  function closeArtist() {
    if (lpCard.hidden) return;
    const done = () => {
      lpBackdrop.hidden = true;
      lpCard.hidden = true;
      lpCard.innerHTML = '';
      lpShowId = null;
    };
    lpBackdrop.classList.add('out');
    lpCard.classList.add('out');
    window.FP_LAYER(); // at once, not when it has faded: the next key is for the page
    focusBack(lpOpener);
    if (reduceMotion()) { done(); return; }
    lpCloseTimer = setTimeout(done, 200);
  }
  lpBackdrop.addEventListener('click', closeArtist);
  lpCard.addEventListener('click', (e) => {
    if (e.target.closest('[data-lp="close"]')) { closeArtist(); return; }
    const act = e.target.closest('[data-lp-act]');
    if (act) { lpAct(act.dataset.lpAct); return; }
    const guide = e.target.closest('[data-guide]');
    if (guide) {
      const [id, opener] = [lpShowId, lpOpener];
      closeArtist();
      GUIDE.open(guide.dataset.guide, { opener, back: () => openArtist(id, opener, false) });
      return;
    }
    const tab = e.target.closest('[data-lp-tab]');
    if (tab) { if (!lpHeld) holdCard(); showPlat(Number(tab.dataset.lpTab)); }
  });

  const pressTarget = (e) => e.target.closest('.block, .item, .alt-row, .act, .gd-row[data-id]');
  function cancelPress() {
    clearTimeout(press.timer);
    clearTimeout(press.vis);
    press.timer = null;
    if (press.el) press.el.classList.remove('pressing');
  }
  function startPress(e) {
    press.type = e.pointerType;
    const t = pressTarget(e);
    if (!t || e.target.closest('.draw, .choose, .alt-main, .act-want, .gd-open')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    cancelPress();
    press.fired = 0;
    press.el = t;
    press.x = e.clientX;
    press.y = e.clientY;
    press.vis = setTimeout(() => t.classList.add('pressing'), 140);
    press.timer = setTimeout(() => {
      press.timer = null;
      press.fired = Date.now();
      t.classList.remove('pressing');
      try { if (navigator.vibrate) navigator.vibrate(12); } catch (err) { /* no haptics on this device */ }
      openArtist(t.dataset.id, t, true);
    }, LP_MS);
  }
  function movePress(e) {
    if (press.timer && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) cancelPress();
  }
  function consumePress() {
    const recent = press.fired && Date.now() - press.fired < 1000;
    press.fired = 0;
    return !!recent;
  }
  for (const host of [board, mineIn, actsView].filter(Boolean)) {
    host.addEventListener('pointerdown', startPress);
    host.addEventListener('pointermove', movePress);
    host.addEventListener('pointerup', cancelPress);
    host.addEventListener('pointercancel', cancelPress);
    host.addEventListener('pointerleave', cancelPress);
    host.addEventListener('contextmenu', (e) => {
      const t = pressTarget(e);
      if (!t) return;
      e.preventDefault();
      // Desktop: right-click opens the card, and so does the keyboard's menu key. Touch long presses are handled by the timer.
      if ((press.type === 'mouse' || byKeys) && !e.target.closest('.draw')) openArtist(t.dataset.id, t, false);
    });
  }

  /* ---------- the card from the keyboard ---------- */
  // Enter on a set picks it, as a tap does; Shift+Enter opens its card, as a long press does. Said once per visit, when
  // the keyboard first reaches the timetable (screen readers read the message out, and know the keys by themselves:
  // aria-keyshortcuts).
  for (const host of [board, mineIn]) {
    host.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !e.shiftKey || e.repeat) return;
      const s = pressTarget(e);
      if (!s) return;
      e.preventDefault(); // not a press of the button as well
      openArtist(s.dataset.id, e.target, false);
    });
  }
  let toldKeys = false;
  board.addEventListener('focusin', (e) => {
    if (toldKeys || !byKeys || !e.target.matches('.block:focus-visible')) return;
    toldKeys = true;
    toast(t('按 Shift + Enter 看表演者介紹'), 4000);
  });

  /* ---------- dock height → --dock-h, so content can scroll clear of it ---------- */
  const dock = $('dock');
  const syncDock = () => root.style.setProperty('--dock-h', `${Math.round(dock.getBoundingClientRect().height)}px`);
  if (typeof ResizeObserver === 'function') new ResizeObserver(syncDock).observe(dock);
  else addEventListener('resize', syncDock);
  syncDock();

  /* ---------- add-on API (pwa.js, cloud.js) ---------- */
  window.FP = {
    store,
    key,
    toast,
    toastAfterCard,
    setSync,
    adopt,
    snapshot: () => ({ picks: [...picks], prefs: [...prefs], t: stamp }),
    t,
    lang,
    day: () => state.day,
    shows: () => SHOWS,
    stages: () => STAGES,
    festNow,
    trying: TRYING,
    view: () => state.view,
    theme: effectiveTheme,
    sourceLinks,
    prose,
    // The set an act plays in, whether it is picked, and picking it (core/guide.js).
    refreshGuides,
    showOf: (name) => SHOWS.find((s) => s.name === name || splitArtists(s.name).includes(name) || ARTISTS[s.name]?.members?.includes(name)),
    picked: (id) => picks.has(id),
    pick: setPick,
    locateShow: (id) => locateShow(id),
    onCommit: (fn) => { commitHooks.push(fn); },
    onboardStep: (step) => { obAddOns.push(step); },
    onboardRefresh: (id) => { if (ob && !ob.leaving && ob.steps[ob.i].id === id) showStep(ob.i); },
    onboardStart: () => startOnboard(),
    closeSheet: () => closeSheet(),
  };

  /* ---------- boot ---------- */
  // Static text in the page template: data-i18n (text) and data-i18n-attr (attributes) hold the Chinese as written.
  if (lang !== 'zh') {
    root.lang = lang;
    document.querySelectorAll('[data-i18n]').forEach((n) => { n.textContent = t(n.textContent.trim()); });
    document.querySelectorAll('[data-i18n-attr]').forEach((n) => n.dataset.i18nAttr.split(' ').forEach((a) => { if (n.hasAttribute(a)) n.setAttribute(a, t(n.getAttribute(a))); }));
    if (EVT.wordmark?.textEn) $('wordmarkText').textContent = EVT.wordmark.textEn;
    if (!EVT.header) $('topSub').textContent = subtitle; // two-line header: no official English for the place, so it stays
    dayBtns.forEach((b, i) => { const d = DAYS[DAY_NUMS[i]]; if (SIMPLE) b.querySelector('b').textContent = `${d.date} ${d.dow}`; else b.querySelector('.tab-sub').textContent = `${d.dow} ${d.date}`; });
  }
  if ($('langBtn')) window.FP_LANG_SWITCH($('langBtn'), lang, t, (to) => { store.set(KEY_LANG, to); location.reload(); });
  renderGrid();
  setView(state.view);
  updateCounts();
  renderNext();
  requestAnimationFrame(scrollBoard);
  if (wantMoved) toastAfterCard(t('已把 {n} 組想看排進「我的」', { n: wantMoved }), 3200);

  // #show-<id> (from an artist page's 在時間表上看): open on that show, then drop it from the address.
  const showLink = /^#show-(.+)$/.exec(location.hash || '');
  if (showLink && BYID.has(showLink[1])) {
    requestAnimationFrame(() => requestAnimationFrame(() => locateShow(showLink[1])));
    if (EVT.mode !== 'artifact') { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* keep the hash */ } }
  }
  // A backup link (#p2-…, or an old #p1-…) restores picks. Each link is handled once per browser.
  const tok = showLink ? '' : (location.hash || '').slice(1);
  if (tok && tok !== store.get(KEY_SEEN)) {
    const link = /^p[12]-/.test(tok) ? readToken(tok) : null;
    if (/^p2-/.test(tok) && !link) openBrokenLink();
    if (link) {
      store.set(KEY_SEEN, tok);
      // Empty browser (new device, cleared data): the picks are stamped old (1), so a newer copy saved in the account
      // (artifact) still wins.
      if (!restore(link, 1)) toastAfterCard(t('跟目前的一樣，不用還原'));
    }
  }
  // A link opened in a tab that already shows this page: only what comes after # differs, so the browser does not load the
  // page again. Load it here, and the link is read as above, with nothing left open over what it shows.
  addEventListener('hashchange', () => {
    if (!/^#(p[12]-|show-)/.test(location.hash)) return;
    store.set(KEY_SEEN, ''); // asked for just now, so also when it was handled before
    window.FP_GUIDE?.forget();
    location.reload();
  });
  // First visit: the walkthrough, after the add-ons (pwa.js) have added their steps. Not over a backup link's
  // question, and not when arriving to see one show (#show-): those visitors get it next time.
  const begin = () => { if (!showLink) startOnboard(); opened = true; sayWaiting(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin, { once: true });
  else begin();
  // On the website, drop the token from the address so a reload or a home-screen shortcut doesn't carry it.
  if (tok && EVT.mode !== 'artifact') {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* keep the hash */ }
  }
})();
