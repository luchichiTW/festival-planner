/* 認識演出者: a step-by-step guide to one act, over the whole screen. Website only, for events with data/guides.json.
   A cover (who they are, the steps), then one screen per song with its player and a few facts about it, then an end
   screen to add the act. app.js puts the buttons on the card and at the top of 陣容; they open here.
   A guide is a small file of its own (guides/<id>.json), loaded when opened and part of the offline copy; only its
   players need a network. How far someone has listened stays on the phone (localStorage fp:<slug>:guide).
   An act without official works to play has the introduction and the end screen only (steps is empty).
   In another language (app.js calls speak) only the guides written in it too are offered (guides/<id>.en.json, .ja.json).
   Wide screens show the cover and the step side by side (guide.css): both panes are always filled. */
(() => {
  const DATA = window.FP_GUIDES;
  if (!DATA || !DATA.list.length) return;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const app = () => window.FP; // app.js runs after this file
  const prose = (s) => app().prose(s);
  let t = (zh, vars) => (vars ? zh.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '') : zh);
  let lang = 'zh';
  let LIST = DATA.list; // the ones offered in the page's language; DATA.list is every one, for progress and backup links
  // The page's language and its t(), before anything is drawn. False: nothing to offer in it.
  function speak(to, translate) {
    t = translate;
    lang = to;
    if (lang !== 'zh') LIST = DATA.list.filter((g) => g[lang]);
    return LIST.length > 0;
  }
  const nameOf = (g) => entry(g.id)?.[lang]?.name || g.name; // g.name stays the data key
  const lineOf = (g) => entry(g.id)?.[lang]?.oneLine || g.oneLine;
  const list3 = (parts) => parts.filter(Boolean).join({ zh: '，', en: ', ', ja: '、' }[lang]);

  /* ---------- how far: { <id>: steps listened to }, the last one listened to at the end ---------- */
  const KEY = () => app().key('guide');
  function heardAll() {
    try { return JSON.parse(app().store.get(KEY())) || {}; } catch (e) { console.warn('[fp] guide progress could not be read; starting over', e); return {}; }
  }
  const songs = (g) => g.steps.length ?? g.steps; // the index holds only how many
  const total = (g) => Math.max(songs(g), 1); // nothing to play: reading the introduction is the one step
  const heard = (g) => Math.min(Number(heardAll()[g.id]) || 0, total(g));
  function hear(g, n) {
    if (n <= heard(g)) return;
    const { [g.id]: _, ...rest } = heardAll();
    app().store.set(KEY(), JSON.stringify({ ...rest, [g.id]: n }));
    document.querySelectorAll(`[data-guide-label="${g.id}"]`).forEach((b) => { b.textContent = label(g.id); });
    app().refreshGuides(); // under this screen, so nobody sees the rows change
  }
  const entry = (id) => DATA.list.find((g) => g.id === id);
  // For the backup link: two characters per guide, in the order of the object above ('' when nothing): its
  // permanent number (data/codes.json) × 16 + steps listened to, in base 62. Room for 240 guides and 15 steps.
  const ABC = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const toToken = () => Object.keys(heardAll()).map(entry).filter((g) => g && heard(g)).map((g) => {
    const v = g.code * 16 + heard(g);
    return ABC[Math.floor(v / 62)] + ABC[v % 62];
  }).join('');
  // Adds what a link holds. Never less than what is here, and what was listened to here stays the latest. False: nothing new.
  function addToken(token) {
    const here = heardAll();
    const from = {};
    (token.match(/../g) || []).forEach((x) => {
      const v = ABC.indexOf(x[0]) * 62 + ABC.indexOf(x[1]);
      const g = DATA.list.find((y) => y.code === v >> 4);
      const n = g && Math.min(v % 16, total(g));
      if (n) from[g.id] = n;
    });
    if (!Object.keys(from).some((id) => from[id] > (here[id] || 0))) return false;
    const all = { ...from, ...here };
    Object.keys(all).forEach((id) => { all[id] = Math.max(from[id] || 0, here[id] || 0); });
    const latest = Object.keys(here).filter((id) => !(id in from));
    const order = [...Object.keys(from), ...latest];
    app().store.set(KEY(), JSON.stringify(Object.fromEntries(order.map((id) => [id, all[id]]))));
    app().refreshGuides();
    return true;
  }
  const finished = (g) => heard(g) >= total(g);
  const listening = () => Object.keys(heardAll()).reverse().map(entry).filter((g) => LIST.includes(g) && heard(g) && !finished(g)); // the latest first
  const of = (name) => LIST.find((g) => g.name === name);
  function label(id) {
    const g = entry(id);
    const n = window.FP ? heard(g) : 0;
    return t(!n ? '不認識？' : n < total(g) ? '繼續認識' : songs(g) ? '再聽一次' : '再看一次');
  }
  const button = (g) => `<button type="button" class="gd-open" data-guide="${g.id}"><span data-guide-label="${g.id}">${label(g.id)}</span></button>`;

  /* ---------- the top of 陣容: the one being listened to, and one not heard yet ---------- */
  // The second is drawn again each time 陣容 is opened, never the same one twice in a row. One with songs that could all
  // be confirmed when there is any.
  const LAST = () => app().key('guide-drawn');
  let drawn = null;
  function draw() {
    const fresh = LIST.filter((g) => !heard(g));
    const good = fresh.filter((g) => songs(g) && !g.unsure);
    const last = app().store.get(LAST());
    const from = (good.length ? good : fresh);
    const other = from.filter((g) => g.id !== last);
    const pool = other.length ? other : from;
    drawn = pool[Math.floor(Math.random() * pool.length)] || null;
    if (drawn) app().store.set(LAST(), drawn.id);
  }
  function featured(again) {
    if (again || !drawn || heard(drawn)) draw();
    const [now] = listening();
    const rows = [now && { g: now, note: t('聽到第 {n} 步', { n: heard(now) }) }, drawn && { g: drawn, note: lineOf(drawn) }].filter(Boolean);
    return rows.length ? rows : [{ g: LIST[0], note: lineOf(LIST[0]) }]; // every one of them finished
  }

  /* ---------- the screen ---------- */
  const el = document.createElement('div');
  el.className = 'gd';
  el.id = 'gd';
  el.hidden = true;
  el.tabIndex = -1;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = '<section class="gd-pane gd-side"></section><section class="gd-pane gd-main"></section>';
  document.body.insertBefore(el, document.getElementById('toast'));
  const [side, main] = el.children;
  const at = { id: null, view: 'cover', i: 0, back: null, list: false, since: 0 };
  const loaded = new Map();

  const nav = (buttons, primary) => `<div class="gd-bar">${buttons.length ? `<div class="tabbar">${buttons.map(([act, text, cls = '']) => `<button type="button" class="tab ${cls}" data-gd="${act}"><b>${text}</b></button>`).join('')}</div>` : ''}${primary ? `<button type="button" class="gd-go" data-gd="${primary[0]}">${primary[1]}</button>` : ''}</div>`;
  const CHECK = () => `<svg class="gd-n" viewBox="0 0 28 28" role="img" aria-label="${t('聽過了')}"><circle cx="14" cy="14" r="13"/><path d="M8.8 14.4l3.6 3.6 6.8-7.6"/></svg>`;
  const num = (n, done) => (done ? CHECK() : `<span class="gd-n">${n}</span>`);
  const about = (s) => list3([s.kind, s.year && t('{y} 年', { y: s.year }), s.by !== 'Spotify' && s.by]);
  const outside = (u) => t(/spotify\.com/.test(u) ? '在 Spotify 打開' : '在 YouTube 打開');
  const link = (u, text) => (u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text));

  // What there is to say, and only that: a guide without a part has no row for it.
  function more(g) {
    const parts = [
      [t('樂評和訪談'), g.love.map((x) => `<h4>${esc(x.h)}</h4><p>${prose(x.t)}</p><small>${link(x.src, x.who)}</small>`)],
      [t('來台演出'), g.shows.map((x) => `<h4>${esc(x.d)}</h4><p>${prose(x.t)}</p>`)],
      [t('風格'), g.genres.length || g.music ? [
        g.genres.length ? `<h4>${g.genres.map(esc).join(lang === 'en' ? ', ' : '、')}</h4>` : '', g.music ? `<p>${prose(g.music)}</p>` : ''] : []],
      [t('成員'), g.members.length ? [`<dl>${g.members.map(([n, r]) => `<div><dt>${esc(n)}</dt><dd>${esc(r)}</dd></div>`).join('')}</dl>`] : []],
    ].filter(([, rows]) => rows.length);
    return parts.length ? `<h3>${t('更多')}</h3><div class="gd-more">${parts.map(([h, rows]) => `<details><summary>${h}</summary><div>${rows.join('')}</div></details>`).join('')}</div>` : '';
  }
  function steps(g) {
    const n = heard(g);
    const now = at.view === 'step' ? at.i : -1;
    return `<ol class="gd-steps">${g.steps.map((s, i) => `<li><button type="button" data-gd="step" data-i="${i}"${i === now ? ' aria-current="step"' : ''}>${num(i + 1, i < n)}<span><b>${esc(s.step)}</b><small>${esc(list3([s.title, s.kind]))}</small></span></button></li>`).join('')}</ol>`;
  }
  // Not all of it could be confirmed (guides.json "unsure"): said in orange on every screen of that guide, the reason on
  // its first one. Words, not only a colour.
  const UNSURE = '資料未完全確認';
  const unsure = (g, why) => (g.unsure ? `<p class="gd-unsure"><b>${t(UNSURE)}</b>${why ? prose(g.unsure) : ''}</p>` : '');
  function cover(g) {
    const n = heard(g);
    const start = !songs(g) ? t('看完了') : !n ? t('開始聽') : n < g.steps.length ? t('從第 {n} 步繼續', { n: n + 1 }) : t('再聽一次');
    side.innerHTML = `<div class="gd-in"><h2 id="gdTitle">${esc(nameOf(g))}</h2><p class="gd-one">${prose(g.oneLine)}</p>${unsure(g, true)}
      <div class="gd-sum">${g.summary.map((s) => `<p>${prose(s)}</p>`).join('')}</div>
      ${songs(g) ? `<h3>${t('一步一步聽')}</h3>${steps(g)}` : ''}${more(g)}
      <p class="gd-src">${t('資料來源：')}${app().sourceLinks(g.sources)}</p></div>${nav([['back', t('返回')]], ['start', start])}`;
  }
  function step(g) {
    const s = g.steps[at.i];
    const last = at.i === g.steps.length - 1;
    main.innerHTML = `<div class="gd-in gd-step"><div class="gd-prog" role="img" aria-label="${t('第 {n} 步，共 {m} 步', { n: at.i + 1, m: g.steps.length })}">${g.steps.map((_, i) => `<i${i <= at.i ? ' class="on"' : ''}></i>`).join('')}</div>
      <div class="gd-head"><p>${list3([esc(nameOf(g)), t('第 {n} 步', { n: at.i + 1 })])}</p><h2>${esc(s.step)}</h2>${unsure(g)}</div>
      <div class="gd-song"><div class="gd-player"></div><h4>${esc(s.title)}</h4><small>${esc(about(s))}</small><small>${link(s.url, outside(s.url))}</small></div>
      <div class="gd-listen"><h3>${t('作品介紹')}</h3><p>${prose(s.listen)}</p></div></div>
      ${nav([['cover', t('回介紹'), 'gd-narrow'], ['prev', t('上一步'), at.i ? '' : 'gd-first']], ['next', t(last ? '聽完了' : '下一步')])}`;
    play();
  }
  function play() {
    const box = main.querySelector('.gd-player');
    if (!box) return;
    const { play: p } = entryData().steps[at.i];
    if (window.FP_EMBED.render(box, p, { dark: app().theme() === 'dark' })) return;
    box.hidden = false;
    box.innerHTML = `<p class="gd-off">${t('沒有網路，連上後就能聽')}</p>`;
  }
  addEventListener('online', () => { if (!el.hidden && at.view === 'step' && main.querySelector('.gd-off')) play(); });

  const HOME = { acts: '回到陣容', mine: '回到我的' };
  function done(g) {
    const show = app().showOf(g.name);
    const on = show && app().picked(show.id);
    main.innerHTML = `<div class="gd-in gd-done"><h2>${t('你現在認識{name}了', { name: `<br>${esc(nameOf(g))}${lang === 'zh' && /[a-z0-9]$/i.test(g.name) ? '&nbsp;' : ''}` })}</h2>${unsure(g)}
      ${show ? `<p class="gd-one">${t(on ? '已經在「我的」裡了。' : window.FP_EVENT.tryout ? '加入我的，時間公布後就知道有沒有撞場。' : '加入我的，就知道有沒有撞場。')}</p>
      <button type="button" class="gd-pick${on ? ' on' : ''}" data-gd="pick">${t(on ? '移除' : '加入我的')}</button>` : ''}
      ${g.more.length ? `<h3>${t('其他作品')}</h3><div class="gd-next">${g.more.map((m) => { const body = `<b>${esc(m.title)}</b><small>${esc(list3([m.kind, m.note]))}</small>`; return m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">${body}</a>` : `<div>${body}</div>`; }).join('')}</div>` : ''}
      <div class="gd-narrow">${more(g)}</div></div>${nav([['cover', t('回介紹'), 'gd-narrow'], ['home', t(HOME[app().view()] || '回到時間表')]])}`; // no big button: 下一步 was there, and one more tap would leave
  }
  // The ones being listened to first and the finished ones last; between them, and among the finished, as in the file.
  // One list, no headings or counts: nothing here says that all of them should be listened to.
  function ordered() {
    const rest = LIST.filter((g) => !heard(g));
    return [...listening(), ...rest, ...LIST.filter(finished)];
  }
  const far = (g) => (finished(g) ? t(songs(g) ? '聽過' : '看過') : heard(g) ? t('聽到第 {n} 步', { n: heard(g) }) : '');
  const row = (g) => `<button type="button" data-gd="guide" data-id="${g.id}"><span><b>${esc(nameOf(g))}</b><small>${prose(lineOf(g))}</small>${g.unsure ? `<small class="gd-unsure">${t(UNSURE)}</small>` : ''}</span><small>${far(g)}</small></button>`;
  function list() {
    side.innerHTML = `<div class="gd-in"><h2 id="gdTitle">${t('認識演出者')}</h2><p class="gd-one">${t('點名字看介紹、聽歌。')}</p>
      <div class="gd-list">${ordered().map(row).join('')}</div>
      ${DATA.next.length && lang === 'zh' ? `<h3>接下來</h3><p class="gd-note">照公布順序陸續加入。</p><div class="gd-soon">${DATA.next.map((n) => `<p>${esc(n)}</p>`).join('')}</div>` : ''}</div>${nav([['back', t('返回')]])}`;
    main.innerHTML = '';
  }

  const entryData = () => loaded.get(at.id);
  // Fills both panes. Going back to the cover takes the player away on a phone, where it would play on unseen.
  function show(view, i = at.i) {
    Object.assign(at, { view, i, since: performance.now() });
    remember();
    el.dataset.view = view;
    if (view === 'list') list();
    else {
      const g = entryData();
      if (!songs(g)) { // no step to show: the end screen takes its place, beside the introduction on a wide screen
        if (view === 'step' || wide()) view = el.dataset.view = at.view = 'done';
        if (view === 'done') hear(g, 1);
      }
      cover(g);
      if (view === 'done') done(g);
      else if (view === 'step' || wide()) step(g);
      else main.innerHTML = '';
    }
    el.querySelectorAll('.gd-in').forEach((p) => { p.scrollTop = 0; });
    el.focus({ preventScroll: true });
  }
  const wide = () => matchMedia('(min-width: 1000px) and (min-height: 600px)').matches;

  async function load(id) {
    if (loaded.has(id)) return true;
    const file = `guides/${id}${lang === 'zh' ? '' : `.${lang}`}.json`;
    const res = await fetch(file);
    if (!res.ok) throw new Error(`${file}: ${res.status}`);
    loaded.set(id, await res.json());
    return true;
  }
  // The page may reload under an open guide (offline.js switches in a new version while the app is in the background,
  // as when someone goes to listen on YouTube): this visit's place is kept, and the guide opens there again.
  const OPEN = () => app().key('guide-open');
  function remember() {
    try { sessionStorage.setItem(OPEN(), JSON.stringify({ id: at.id, view: at.view, i: at.i, list: at.list })); } catch (e) { console.warn('[fp] the open guide could not be kept for a reload', e); }
  }
  function forget() {
    try { sessionStorage.removeItem(OPEN()); } catch (e) { console.warn('[fp] the closed guide could not be cleared', e); }
  }
  function reopen() {
    let was = null;
    try { was = JSON.parse(sessionStorage.getItem(OPEN())); } catch (e) { console.warn('[fp] the open guide could not be read back', e); }
    if (!was || !LIST.length) return;
    from({ list: was.list });
    if (was.view === 'list') { appear(); show('list'); } else openGuide(was.id, was);
  }

  // to: { view, i }, to go straight to a step instead of the cover.
  async function openGuide(id, to) {
    const g = LIST.find((x) => x.id === id);
    if (!g) { forget(); return; }
    Object.assign(at, { id, i: 0, view: 'cover' }); // left before it has loaded, 返回 still knows it is not the list
    el.setAttribute('aria-labelledby', 'gdTitle');
    el.dataset.view = 'cover';
    side.innerHTML = `<div class="gd-in"><h2 id="gdTitle">${esc(nameOf(g))}</h2><p class="gd-one">${prose(lineOf(g))}</p></div>${nav([['back', t('返回')]])}`;
    main.innerHTML = '';
    appear();
    try {
      await load(id);
    } catch (e) {
      console.error('[fp] guide not loaded', e);
      if (at.id === id && !el.hidden) side.innerHTML = side.innerHTML.replace(/<\/p><\/div>/, `</p><p class="gd-note">${t('這份指南沒有載入成功，請連上網路再試一次。')}</p></div>`).replace(/<\/div>$/, `<button type="button" class="gd-go" data-gd="retry">${t('再試一次')}</button></div>`);
      return;
    }
    if (at.id !== id || el.hidden) return; // left before it arrived
    const n = heard(g);
    at.i = n < songs(g) ? n : 0;
    if (to && to.i < total(g)) show(to.view, to.i); else show('cover');
  }
  function appear() {
    el.hidden = false;
    document.querySelector('.app').inert = true;
    el.focus({ preventScroll: true });
  }
  function close(goBack) {
    el.hidden = true;
    forget();
    side.innerHTML = '';
    main.innerHTML = ''; // and the player with it
    const { id } = at;
    at.id = null;
    document.querySelector('.app').inert = false;
    const { back, opener } = at;
    // The rows in 陣容 may have been drawn again meanwhile: the way in is then the row's new button, or the list's.
    const way = () => (opener && document.contains(opener) ? opener : document.querySelector(`.gd-in-acts [data-guide="${id}"]`) || document.querySelector('.gd-in-acts [data-guides]'));
    at.back = null;
    if (goBack && back) back();
    else if (opener) way()?.focus({ preventScroll: true });
  }
  function back() {
    if (at.view !== 'list' && at.list) { at.id = null; show('list'); return; }
    close(true);
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-gd]');
    if (!b) return;
    const g = entryData();
    const act = b.dataset.gd;
    // A finger still tapping from the screen before: not a choice made on this one. (detail 0: the keyboard.)
    if (e.detail && performance.now() - at.since < 300) return;
    if (act === 'back') back();
    else if (act === 'retry') openGuide(at.id);
    else if (act === 'guide') openGuide(b.dataset.id);
    else if (act === 'home') close(false);
    else if (act === 'cover') show('cover');
    else if (act === 'step') show('step', Number(b.dataset.i));
    else if (act === 'start') { const n = heard(g); show('step', n < g.steps.length ? n : 0); }
    else if (act === 'prev') { if (at.i) show('step', at.i - 1); else show('cover'); }
    else if (act === 'next') {
      hear(g, at.i + 1);
      if (at.i === g.steps.length - 1) show('done'); else show('step', at.i + 1);
    } else if (act === 'pick') {
      const s = app().showOf(g.name);
      app().pick(s.id, !app().picked(s.id));
      const top = main.querySelector('.gd-in').scrollTop;
      done(g);
      main.querySelector('.gd-in').scrollTop = top;
      main.querySelector('.gd-pick').focus({ preventScroll: true });
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || el.hidden) return;
    e.stopPropagation();
    back();
  }, true);

  // back: what 返回 goes to instead of the page (the card it was opened from).
  const from = (o = {}) => Object.assign(at, { back: o.back || null, opener: o.opener || null, list: !!o.list });
  document.addEventListener('DOMContentLoaded', reopen); // app.js has run by then
  window.FP_GUIDE = {
    speak, nameOf, of, label, button, finished, featured, toToken, addToken, forget,
    count: () => LIST.length,
    open(id, o) { from(o); openGuide(id); },
    openList(o) { from({ ...o, list: true }); appear(); show('list'); },
  };
})();
