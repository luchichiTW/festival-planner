/* festival-planner: the "status": "lineup" page — the acts announced so far, before the timetable is out.
   The names are in the HTML (scripts/build.mjs writes them, so readers without JavaScript see the lineup); this script
   adds English, the theme switch, the artist card (a tap or a long press on an act, in the same shape as the
   planner's card in core/app.js) and 想看: acts marked on this phone, which the planner adds to the picks once the
   timetable is out. Data: window.FP_LINEUP (event.json, data/lineup.json); each act's intro and links are in the page
   itself (#luAbout, for readers without JavaScript), and the card shows that same copy. */
(() => {
  const L = window.FP_LINEUP;
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const key = (name) => `fp:${L.slug}:${name}`;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked: the choice lasts this visit */ } },
  };

  // Language: the same key and rule as the planner (Chinese unless EN was picked; switching reloads), so the choice
  // carries over when this page becomes the planner.
  const lang = (L.languages || ['zh']).includes(store.get(key('lang'))) ? store.get(key('lang')) : 'zh';
  const DICT = lang === 'zh' ? null : (window.FP_I18N && window.FP_I18N[lang]) || null;
  function t(zh, vars) {
    const s = (DICT && DICT[zh]) || zh;
    return vars ? s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? '')) : s;
  }
  const nameOf = (a) => (lang !== 'zh' && a.en) || a.name;
  const own = (k) => (lang === 'ja' && L[`${k}Ja`]) || L[`${k}En`]; // Japanese, or the English one when there is none
  const altOf = (a) => (lang === 'zh' ? a.en || '' : a.en ? a.name : '');
  const dateText = lang === 'en' ? L.dataDate : L.dataDate.split('-').map(Number).join('/');

  if (lang !== 'zh') {
    root.lang = lang;
    if (L.wordmark?.textEn) $('wordmarkText').textContent = L.wordmark.textEn;
    if (own('subtitle')) $('topSub').textContent = own('subtitle');
    $('luTitle').textContent = t('已公布陣容');
    $('luSub').textContent = t('{n} 組・{date} 更新', { n: L.acts.length, date: dateText });
    $('luIntro').textContent = t('先標想看的演出，時間表公布後會自動加進「我的」。');
    document.querySelectorAll('.lu-tile').forEach((li) => {
      const a = L.acts[Number(li.dataset.i)];
      // The official English name first, the Chinese under it; an act without one keeps the page's own markup (where its
      // name may break, scripts/build.mjs).
      if (a.en) li.querySelector('.lu-open').innerHTML = `<b>${esc(nameOf(a))}</b>${altOf(a) ? `<i>${esc(altOf(a))}</i>` : ''}`;
      li.querySelector('.lu-want span').textContent = t('想看');
      li.querySelector('.lu-want').setAttribute('aria-label', t('想看：{name}', { name: nameOf(a) }));
    });
    const demoBtn = $('luDemoBtn');
    if (demoBtn && L.demo) {
      demoBtn.textContent = t('用{name}試玩', { name: L.demo.nameEn || L.demo.name });
      document.querySelectorAll('.lu-demo img').forEach((img) => { img.alt = t('{name} 排團工具的時間表畫面', { name: L.demo.nameEn || L.demo.name }); });
    }
    $('luSource').textContent = own('sourceNote') || L.sourceNote;
    $('luDisclaimer').textContent = own('disclaimer');
    document.querySelectorAll('[data-i18n]').forEach((n) => { n.textContent = t(n.textContent); });
    const search = $('luSearch');
    if (search) { search.placeholder = t('搜尋藝人'); search.setAttribute('aria-label', t('搜尋藝人')); }
  }
  if ($('langBtn')) window.FP_LANG_SWITCH($('langBtn'), lang, t, (to) => { store.set(key('lang'), to); location.reload(); });

  /* ---------- theme: the planner's rule — flip light ↔ dark; flipping to what the system shows follows it again ---------- */
  const themeBtn = $('themeBtn');
  const saved = store.get(key('theme'));
  if (saved === 'light' || saved === 'dark') root.setAttribute('data-theme', saved);
  const systemTheme = () => (window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  const effectiveTheme = () => root.getAttribute('data-theme') || systemTheme();
  function syncThemeBtn() {
    const m = effectiveTheme();
    themeBtn.dataset.mode = m;
    themeBtn.setAttribute('aria-label', m === 'dark' ? t('切換成淺色模式') : t('切換成深色模式'));
  }
  themeBtn.addEventListener('click', () => {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    if (next === systemTheme()) { root.removeAttribute('data-theme'); store.set(key('theme'), 'system'); }
    else { root.setAttribute('data-theme', next); store.set(key('theme'), next); }
    syncThemeBtn();
  });
  try { matchMedia('(prefers-color-scheme: light)').addEventListener('change', syncThemeBtn); } catch (e) { /* old Safari: the button still works */ }
  syncThemeBtn();

  /* ---------- 想看: acts marked on this phone, by their id; the planner adds their sets to the picks later ---------- */
  const KEY_WANT = key('want');
  const want = (() => {
    try {
      const raw = JSON.parse(store.get(KEY_WANT) || 'null');
      return Array.isArray(raw?.ids) ? raw.ids.filter((id) => typeof id === 'string') : [];
    } catch (e) { return []; }
  })();
  const app = document.querySelector('.lu-app');
  const dock = $('luDock');
  const bar = $('luBar');
  // The acts scroll clear of whatever sits at the bottom (the count, the search field): its height, kept current.
  const fitDock = () => app.style.setProperty('--dock', `${dock.offsetHeight}px`);
  if (window.ResizeObserver) new ResizeObserver(fitDock).observe(dock);
  function renderWant() {
    const on = new Set(want);
    document.querySelectorAll('.lu-tile').forEach((li) => {
      li.querySelector('.lu-want').setAttribute('aria-pressed', String(on.has(L.acts[Number(li.dataset.i)].id)));
    });
    // Only the acts still on this lineup count (an act the festival took off keeps its mark, unseen).
    const n = L.acts.filter((a) => on.has(a.id)).length;
    bar.hidden = !n;
    if (n) bar.innerHTML = `<b>${esc(t('已標 {n} 組想看', { n }))}</b><span>${esc(t('時間表公布後自動加進「我的」'))}</span>`;
    fitDock();
  }
  document.querySelectorAll('.lu-want').forEach((b) => { b.hidden = false; });
  $('luIntro').hidden = false;
  // The acts open their card, so the list of intros after them (for readers without JavaScript) goes. core/lineup.css
  // already hides it before this runs; this is for browsers that don't know its media query.
  $('luAbout').hidden = true;
  $('luGrid').addEventListener('click', (e) => {
    const b = e.target.closest('.lu-want');
    if (!b) return;
    const id = L.acts[Number(b.closest('.lu-tile').dataset.i)].id;
    const at = want.indexOf(id);
    if (at >= 0) want.splice(at, 1);
    else want.push(id);
    store.set(KEY_WANT, JSON.stringify({ v: 1, ids: want, t: Date.now() }));
    renderWant();
    if (at < 0) askHomeScreen(b);
  });
  renderWant();

  /* ---------- artist card ---------- */
  const LP_MS = 450;
  const lpCard = $('lpCard');
  const lpBackdrop = $('lpBackdrop');
  // The links the festival lists, as a row of round buttons at the foot of the card: the platform's mark drawn as a
  // one-colour line glyph, its name (from the page, scripts/validate.mjs LINEUP_LINKS) under it.
  let lpOpener = null;
  let lpCloseTimer = null;
  let lpHold = false;
  const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function openArtist(i, opener, holding) {
    const a = L.acts[i];
    // The act's intro and links, as the page has them (already in English when that was picked: [data-i18n] above).
    const about = document.querySelector(`.lu-act[data-i="${i}"]`);
    const tile = document.querySelector(`.lu-tile[data-i="${i}"] .lu-open b`);
    if (!a || !about || !tile) return;
    // In the order the festival's page lists them (lineup.json keeps that order).
    const links = [...about.querySelectorAll('.lu-act-links a')].filter((x) => FP_GLYPH(x.dataset.k)).map((x) => (
      `<a href="${esc(x.getAttribute('href'))}" target="_blank" rel="noopener"><span class="lu-ico">${FP_GLYPH(x.dataset.k)}</span><span>${esc(x.textContent)}</span></a>`
    )).join('');
    showCard(`
      <span class="lu-tba">${t('舞台和時間待公布')}</span>
      <button type="button" class="sr-only" data-lp="close">${t('關閉')}</button>
      <h2 class="lp-name" id="lpName">${tile.innerHTML}</h2>
      ${altOf(a) ? `<p class="lp-note">${esc(altOf(a))}</p>` : ''}
      ${about.querySelector('.lu-act-bio').innerHTML}
      ${links ? `<nav class="lu-links" aria-label="${t('官方連結')}">${links}</nav>` : ''}`, opener, holding);
  }
  // The centred card: an act, or the Home Screen steps. Focus goes back to what opened it when it closes.
  function showCard(html, opener, holding) {
    clearTimeout(lpCloseTimer);
    lpOpener = opener || null;
    lpCard.innerHTML = html;
    root.classList.add('lu-locked');
    lpBackdrop.classList.remove('out');
    lpCard.classList.remove('out');
    // While the finger that opened the card is still down, its release must not land on a link or the backdrop.
    lpHold = !!holding;
    const pe = holding ? 'none' : '';
    lpBackdrop.style.pointerEvents = pe;
    lpCard.style.pointerEvents = pe;
    if (holding) setTimeout(releaseHold, 1500);
    lpBackdrop.hidden = false;
    lpCard.hidden = false;
    lpCard.scrollTop = 0;
    lpCard.setAttribute('tabindex', '-1');
    if (!holding) window.FP_LAYER(); // held: once the finger is up (releaseHold)
    lpCard.focus({ preventScroll: true });
  }
  function releaseHold() {
    if (!lpHold) return;
    lpHold = false;
    setTimeout(() => { lpBackdrop.style.pointerEvents = ''; lpCard.style.pointerEvents = ''; window.FP_LAYER(); }, 80);
  }
  document.addEventListener('pointerup', releaseHold, true);
  document.addEventListener('pointercancel', releaseHold, true);
  // Focus goes back to the act that opened the card (keyboards and screen readers carry on from there); after a touch
  // or a click it comes back without a focus ring, the way an iPhone app looks.
  let byPointer = false;
  document.addEventListener('pointerdown', () => { byPointer = true; }, true);
  document.addEventListener('keydown', () => { byPointer = false; }, true);
  function closeArtist() {
    if (lpCard.hidden) return;
    const done = () => {
      lpBackdrop.hidden = true;
      lpCard.hidden = true;
      lpCard.innerHTML = '';
      root.classList.remove('lu-locked');
      window.FP_LAYER();
      const back = lpOpener;
      if (!back || !document.contains(back)) return;
      if (byPointer) {
        back.classList.add('no-ring');
        back.addEventListener('blur', () => back.classList.remove('no-ring'), { once: true });
      }
      back.focus({ preventScroll: true });
    };
    if (reduceMotion()) { done(); return; }
    lpBackdrop.classList.add('out');
    lpCard.classList.add('out');
    lpCloseTimer = setTimeout(done, 200);
  }
  lpBackdrop.addEventListener('click', closeArtist);

  /* ---------- on an iPhone, the day's first 想看 asks to add the page to the Home Screen first ---------- */
  // Safari and the Home Screen app keep separate storage, so marks made in Safari never reach the app (and the
  // planner it becomes). Once a day (the planner's count, fp:<slug>:install-hint); not in the app itself, nor in an
  // app's built-in browser, which can't add to the Home Screen. Computers and Android keep one storage: no card.
  const A2HS = window.FP_A2HS;
  const KEY_INSTALL = key('install-hint');
  function askHomeScreen(opener) {
    if (!A2HS || !A2HS.isIOS || A2HS.standalone || A2HS.inApp) return;
    if (A2HS.shownToday(store.get(KEY_INSTALL)) >= 1) return;
    store.set(KEY_INSTALL, A2HS.countShown(store.get(KEY_INSTALL)));
    const pictures = A2HS.pictures(L.iosInstallSteps, L.iosInstallStepsBefore27);
    showCard(`<div class="lu-a2hs">
      <h2 class="lp-name" id="lpName">${t('先加主畫面再標想看！')}</h2>
      <p class="lu-a2hs-desc">${pictures ? t('在 Safari 標的想看，到主畫面不會跟過去。照下面 5 步加到主畫面，之後點圖示打開再標。') : t('記得先點「分享」→「加入主畫面」，從圖示打開再標想看；在瀏覽器標的，到主畫面不會跟過去。')}</p>
      ${pictures ? A2HS.guide(pictures, t) : ''}
      ${pictures ? `<button type="button" class="lu-ok" data-lp="next">${t('下一步')}</button><button type="button" class="lu-later" data-lp="close">${t('先不加，直接使用')}</button>`
    : `<button type="button" class="lu-ok" data-lp="close" aria-label="${esc(t('知道了'))}">👌</button>`}</div>`, opener, false);
  }
  lpCard.addEventListener('click', (e) => {
    if (e.target.closest('[data-lp="close"]') || (e.target.closest('[data-lp="next"]') && !A2HS.turn(lpCard, 1))) closeArtist();
  });
  lpCard.addEventListener('a2hs', (e) => { lpCard.querySelector('[data-lp="next"]').textContent = e.detail.last ? t('知道了') : t('下一步'); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeArtist(); });

  /* ---------- tap or long press an act ---------- */
  const grid = $('luGrid');
  const press = { timer: null, vis: null, x: 0, y: 0, el: null, fired: 0, type: '' };
  function cancelPress() {
    clearTimeout(press.timer);
    clearTimeout(press.vis);
    press.timer = null;
    if (press.el) press.el.classList.remove('pressing');
  }
  grid.addEventListener('pointerdown', (e) => {
    press.type = e.pointerType;
    const tile = e.target.closest('.lu-tile');
    if (!tile || e.target.closest('.lu-want') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    cancelPress();
    press.fired = 0;
    press.el = tile;
    press.x = e.clientX;
    press.y = e.clientY;
    press.vis = setTimeout(() => tile.classList.add('pressing'), 140);
    press.timer = setTimeout(() => {
      press.timer = null;
      press.fired = Date.now();
      tile.classList.remove('pressing');
      try { if (navigator.vibrate) navigator.vibrate(12); } catch (err) { /* no haptics on this device */ }
      openArtist(Number(tile.dataset.i), tile.querySelector('.lu-open'), true);
    }, LP_MS);
  });
  grid.addEventListener('pointermove', (e) => { if (press.timer && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) cancelPress(); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) grid.addEventListener(type, cancelPress);
  grid.addEventListener('contextmenu', (e) => {
    const tile = e.target.closest('.lu-tile');
    if (!tile || e.target.closest('.lu-want')) return;
    e.preventDefault();
    // Desktop: right-click opens the card. Touch long presses are handled by the timer.
    if (press.type === 'mouse') openArtist(Number(tile.dataset.i), tile.querySelector('.lu-open'), false);
  });
  grid.addEventListener('click', (e) => {
    const open = e.target.closest('.lu-open');
    if (!open) return;
    // The release that ends a long press is not a tap.
    if (press.fired && Date.now() - press.fired < 1000) { press.fired = 0; return; }
    openArtist(Number(open.closest('.lu-tile').dataset.i), open, false);
  });

  /* ---------- search (only once the lineup is long: the build adds the field) ---------- */
  const search = $('luSearch');
  if (search) {
    const fold = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
    const empty = $('luEmpty');
    search.addEventListener('input', () => {
      const q = fold(search.value);
      let shown = 0;
      document.querySelectorAll('.lu-tile').forEach((li) => {
        const a = L.acts[Number(li.dataset.i)];
        const hit = !q || fold(a.name).includes(q) || fold(a.en).includes(q);
        li.hidden = !hit;
        if (hit) shown += 1;
      });
      empty.hidden = shown > 0;
      if (!shown) empty.textContent = t('找不到「{q}」。試試別的寫法，或用英文名。', { q: search.value.trim() });
    });
    search.addEventListener('keydown', (e) => { if (e.key === 'Enter') search.blur(); });
  }
})();
