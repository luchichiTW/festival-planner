/* Venue map and official information (data/venue.json): opened from the dock's map button. Pinch or double-tap to zoom,
   drag to pan. On the map, tapping a stage shows what's on there and a walking-directions link (Apple Maps on
   iPhone, Google Maps elsewhere). Hotspots are percentages of the image, so they follow any zoom.
   The organizer's pictures are not kept on this site: the phone loads them from the official site when the map is
   opened, and then keeps them on that phone, where sw.js answers with them when there is no network. Someone who never
   opens the map gets none of them.
   Without pictures, the button opens links to the official pages and the way to each stage. */
(() => {
  const FP = window.FP;
  const V = window.FP_VENUE;
  const btn = document.getElementById('mapBtn');
  if (!FP || !V || !btn) return;
  const { t, lang } = FP;
  const en = lang !== 'zh'; // the official English pictures and labels are the ones to show in Japanese too
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const isApple = /iP(hone|od|ad)|Macintosh/.test(navigator.userAgent);
  const directions = ({ lat, lng }) => isApple
    ? `https://maps.apple.com/?daddr=${lat},${lng}&dirflg=w`
    : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`;
  const official = V.links || [];
  const officialLinks = () => (official.length ? `
        <div class="mv-links">${official.map((l) => `<a class="pill-btn" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(en && l.en ? l.en : l.label)}</a>`).join('')}</div>` : '');
  // Our own data, so it is there without a network (the directions open in the phone's map app).
  const walk = () => {
    const at = V.map?.locations || {};
    const list = FP.stages().filter((s) => at[s.id]);
    return list.length ? `
        <h3>${t('走到舞台')}</h3>
        <div class="mv-walk">${list.map((s) => `<a href="${directions(at[s.id])}" target="_blank" rel="noopener" style="--c:${esc(s.c)}"><i></i><b>${esc(s.name)}</b><span>${t('導航前往')}</span></a>`).join('')}</div>` : '';
  };

  // Before the official map is out (venue.json "pending"): a note saying where it will be. With no other official
  // images, the button opens just the note; with some (the official timetables), the note is the first tab.
  const note = () => `
        <div class="ob-icon" aria-hidden="true">🗺️</div>
        <h2 id="mvWaitTitle">${t('場地圖')}</h2>
        <p>${t('官方還沒公布場地圖。公布後會放在這裡：點舞台就能看接下來的演出、一鍵導航。')}</p>
        ${V.pending.url ? `<a class="pill-btn" href="${esc(V.pending.url)}" target="_blank" rel="noopener">${t('官網的場地資訊')}</a>` : ''}`;
  const linksOnly = () => `
        <h2 id="mvWaitTitle">${t('場地和官方資訊')}</h2>
        <p>${t('官方的地圖、時間表和入場資訊在官網，連上網路才看得到。')}</p>${officialLinks()}${walk()}`;
  if (!(V.images && V.images.length)) {
    if (!V.pending && !official.length) return;
    const wait = document.createElement('div');
    wait.className = 'mv mv-wait';
    wait.hidden = true;
    wait.setAttribute('role', 'dialog');
    wait.setAttribute('aria-modal', 'true');
    wait.setAttribute('aria-labelledby', 'mvWaitTitle');
    wait.innerHTML = `
      <div class="mv-wait-in">${V.pending ? note() : linksOnly()}
      </div>
      <div class="mv-bar"><div class="mv-fill"></div><button type="button" class="dock-btn mv-done" data-mv-close>${t('返回')}</button></div>`;
    document.body.append(wait);
    let back = null;
    const close = () => { wait.hidden = true; window.FP_LAYER(); if (back && document.contains(back)) back.focus(); };
    btn.addEventListener('click', () => { back = document.activeElement; wait.hidden = false; window.FP_LAYER(); wait.querySelector('[data-mv-close]').focus({ preventScroll: true }); });
    wait.addEventListener('click', (e) => { if (e.target.closest('[data-mv-close]')) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !wait.hidden) { e.stopPropagation(); close(); } }, true);
    window.FP_MAP = { open: () => btn.click(), close };
    return;
  }
  const fmt = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

  const entry = (im) => ({ ...im, label: en && im.en ? im.en : im.label, file: en && im.srcEn ? im.srcEn : im.src });
  const images = [
    ...(V.pending ? [{ pending: true, label: t('場地圖') }] : []),
    ...V.images.map(entry),
  ];
  const theirs = images.filter((im) => im.remote).map((im) => im.file); // the pictures on the official site
  // Hotspots line up with the map they were measured on; an English map with a different layout gets none.
  const spotsFor = (im) => (im.map && (!en || !im.srcEn || im.srcEn === im.src || V.map?.regionsEn) ? (en && V.map?.regionsEn) || V.map?.regions || {} : {});

  const ov = document.createElement('div');
  ov.className = 'mv';
  ov.hidden = true;
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', t('場地圖與官方時間表'));
  ov.innerHTML = `
    <div class="mv-stage" id="mvStage"><div class="mv-pan" id="mvPan"><img id="mvImg" alt="" draggable="false" referrerpolicy="no-referrer"><div class="mv-spots" id="mvSpots"></div></div></div>
    ${V.pending ? `<div class="mv-wait-in" id="mvWait" hidden>${note()}</div>` : ''}
    ${theirs.length ? `<p class="mv-load" id="mvLoad" hidden>${t('從官網載入中…')}</p>
    <div class="mv-wait-in" id="mvOff" hidden>
        <h2>${t('這張圖現在載不到')}</h2>
        <p>${t('圖片放在官網，連上網路後會再試一次。')}</p>${officialLinks()}${walk()}
    </div>
    <p class="mv-kept" id="mvKept" role="status"></p>` : ''}
    <div class="mv-pop glass" id="mvPop" hidden></div>
    <div class="mv-bar">
      ${images.length > 1 ? `<div class="tabbar" role="tablist">${images.map((im, i) => `<button type="button" class="tab" role="tab" data-mv="${i}" aria-pressed="${i === 0}"><b>${esc(im.label)}</b></button>`).join('')}</div>` : '<div class="mv-fill"></div>'}
      <button type="button" class="dock-btn mv-done" data-mv-close>${t('返回')}</button>
    </div>`;
  document.body.append(ov);
  const stage = ov.querySelector('#mvStage');
  const pan = ov.querySelector('#mvPan');
  const img = ov.querySelector('#mvImg');
  const spots = ov.querySelector('#mvSpots');
  const pop = ov.querySelector('#mvPop');
  const wait = ov.querySelector('#mvWait');
  const loading = ov.querySelector('#mvLoad');
  const off = ov.querySelector('#mvOff');

  /* ---------- zoom & pan ---------- */
  const view = { s: 1, x: 0, y: 0, w: 0, h: 0, fitX: 0, fitY: 0, top: 0, bottom: 0 };
  // The stage is the whole screen, so a zoomed picture runs under the status bar and the tabs float on it. At rest, and
  // at the ends of a drag, the picture keeps to the free space between them, so none of it stays hidden.
  const FREE_GAP = 8;
  function fit() {
    const r = stage.getBoundingClientRect();
    const iw = img.naturalWidth || 1;
    const ih = img.naturalHeight || 1;
    view.top = (parseFloat(getComputedStyle(stage).paddingTop) || 0) + FREE_GAP; // the padding holds the status bar's height
    view.bottom = ov.querySelector('.mv-bar').getBoundingClientRect().top - r.top - FREE_GAP;
    const k = Math.min(r.width / iw, (view.bottom - view.top) / ih);
    view.w = iw * k;
    view.h = ih * k;
    view.fitX = (r.width - view.w) / 2;
    view.fitY = view.top + (view.bottom - view.top - view.h) / 2;
    pan.style.width = `${view.w}px`;
    pan.style.height = `${view.h}px`;
    reset();
  }
  function clamp() {
    const r = stage.getBoundingClientRect();
    const sw = view.w * view.s;
    const sh = view.h * view.s;
    const lim = (pos, size, from, to, fit0) => (size <= to - from ? from + (to - from - size) / 2 - fit0 : Math.min(from - fit0, Math.max(to - size - fit0, pos)));
    view.x = lim(view.x, sw, 0, r.width, view.fitX);
    view.y = lim(view.y, sh, view.top, view.bottom, view.fitY);
  }
  function apply(animate) {
    clamp();
    pan.style.transition = animate ? 'transform .25s ease' : 'none';
    pan.style.transform = `translate(${view.fitX + view.x}px, ${view.fitY + view.y}px) scale(${view.s})`;
  }
  function reset() { view.s = 1; view.x = 0; view.y = 0; apply(false); }
  // Zoom to scale s keeping the stage point (px, py) still.
  function zoomAt(s, px, py, animate) {
    const ns = Math.min(6, Math.max(1, s));
    const ix = (px - view.fitX - view.x) / view.s;
    const iy = (py - view.fitY - view.y) / view.s;
    view.x = px - view.fitX - ix * ns;
    view.y = py - view.fitY - iy * ns;
    view.s = ns;
    apply(animate);
  }

  const pts = new Map();
  let start = null;
  let moved = 0;
  let downSpot = null; // pointer capture retargets later events to the stage, so remember the hotspot at touch-down
  let lastTap = 0;
  const local = (e) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  stage.addEventListener('pointerdown', (e) => {
    if (!pts.size) downSpot = e.target.closest('[data-spot]');
    stage.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, local(e));
    moved = 0;
    const [a, b] = [...pts.values()];
    start = { s: view.s, x: view.x, y: view.y, a: { ...a }, d: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0, m: b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !start) return;
    pts.set(e.pointerId, local(e));
    const [a, b] = [...pts.values()];
    if (b && start.d) {
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      view.s = start.s; view.x = start.x + (m.x - start.m.x); view.y = start.y + (m.y - start.m.y);
      zoomAt(start.s * (d / start.d), m.x, m.y, false);
      moved = 99;
    } else if (!b) {
      const dx = a.x - start.a.x;
      const dy = a.y - start.a.y;
      moved = Math.max(moved, Math.hypot(dx, dy));
      if (view.s > 1) { view.x = start.x + dx; view.y = start.y + dy; apply(false); }
    }
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    const p = pts.get(e.pointerId);
    pts.delete(e.pointerId);
    if (pts.size) { const [a] = [...pts.values()]; start = { s: view.s, x: view.x, y: view.y, a: { ...a }, d: 0, m: null }; return; }
    if (moved > 8) return;
    if (downSpot) { openStage(downSpot.dataset.spot); downSpot = null; return; }
    const now = performance.now();
    if (now - lastTap < 300) { lastTap = 0; if (view.s > 1.05) { view.s = 1; view.x = 0; view.y = 0; apply(true); } else zoomAt(2.5, p.x, p.y, true); return; }
    lastTap = now;
    if (!pop.hidden) pop.hidden = true;
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', (e) => { pts.delete(e.pointerId); });
  // Enter or space on a hotspot: a click without a pointer (detail 0). On into what it opened.
  spots.addEventListener('click', (e) => {
    const spot = e.target.closest('[data-spot]');
    if (!spot || e.detail) return;
    openStage(spot.dataset.spot);
    pop.querySelector('button, a')?.focus({ preventScroll: true });
  });

  /* ---------- stage popup: what's on there, and directions ---------- */
  function openStage(id) {
    const st = FP.stages().find((s) => s.id === id);
    if (!st) return;
    const now = FP.festNow();
    const days = window.FP_EVENT.days.map((d) => d.date);
    const dayN = days.indexOf(now.iso) + 1;
    const day = dayN || FP.day();
    const list = FP.shows().filter((s) => s.stage.id === id && s.day === day && (!dayN || s.end > now.min)).slice(0, 4);
    const loc = V.map?.locations?.[id];
    pop.style.setProperty('--c', st.c);
    pop.innerHTML = `<div class="mv-pop-h"><i></i><b>${esc(st.name)}</b>${dayN ? `<span>${t('接下來')}</span>` : `<span>${esc(window.FP_EVENT.days[day - 1].label)}</span>`}</div>
      ${list.length ? `<div class="mv-list">${list.map((s) => `<button type="button" data-go="${s.id}"><span>${fmt(s.start)}</span>${esc(s.label)}</button>`).join('')}</div>` : `<p class="mv-none">${t('今天這個舞台沒有接下來的演出')}</p>`}
      ${loc ? `<a class="mv-go" href="${directions(loc)}" target="_blank" rel="noopener">${t('導航前往')}</a>` : ''}`;
    pop.hidden = false;
  }
  pop.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { close(); FP.locateShow(go.dataset.go); }
  });

  /* ---------- keeping the official pictures on this phone (sw.js reads the same cache) ---------- */
  const SAVED = `official-${window.FP_EVENT.slug}`;
  const kept = ov.querySelector('#mvKept');
  let saving = false;
  let fade = 0;
  // Words over the picture, only while something is happening: nothing to press, and the picture does not move for them.
  // `ms`: gone again after that long.
  const say = (text, ms) => {
    clearTimeout(fade);
    kept.textContent = text;
    kept.classList.add('on');
    if (ms) fade = setTimeout(() => kept.classList.remove('on'), ms);
  };
  const isSaved = async () => {
    const cache = await caches.open(SAVED);
    return (await Promise.all(theirs.map((u) => cache.match(u, { ignoreVary: true })))).every(Boolean);
  };
  // Asked whenever the map is opened, and when the network is back: kept already (then not a word), or keep them now.
  async function keep() {
    // No service worker (a private window, the very first moments): nothing could show them again, so nothing is kept.
    if (!kept || saving || !navigator.serviceWorker?.controller || !window.caches) return;
    const saved = await isSaved().catch((e) => { console.warn('[fp] saved pictures cannot be read', e); return true; });
    if (!saved) save();
  }
  // Another site's answer cannot be looked into, so a picture is only kept once it has shown as a picture.
  const shows = (url) => new Promise((resolve, reject) => {
    const i = new Image();
    i.referrerPolicy = 'no-referrer';
    i.onload = resolve;
    i.onerror = () => reject(new Error(`not a picture: ${url}`));
    i.src = url;
  });
  async function save() {
    if (saving) return;
    saving = true;
    let problem = null;
    try {
      const cache = await caches.open(SAVED);
      for (const [i, url] of theirs.entries()) {
        say(`${t('正在存到手機')} ${i + 1}/${theirs.length}`);
        if (await cache.match(url, { ignoreVary: true })) continue;
        await shows(url);
        await cache.put(url, await fetch(url, { mode: 'no-cors', referrerPolicy: 'no-referrer' }));
      }
    } catch (e) {
      console.warn('[fp] official pictures not saved', e);
      problem = e;
    }
    saving = false;
    if (problem) say(t('還沒存到手機，下次打開地圖會再試'), 4000);
    else say(t('已存到手機，沒網路也能看'), 2500);
  }
  if (kept && navigator.serviceWorker) navigator.serviceWorker.addEventListener('controllerchange', () => { if (!ov.hidden) keep(); });

  /* ---------- open / switch / close ---------- */
  let current = 0;
  function show(i) {
    current = i;
    pop.hidden = true;
    const im = images[i];
    ov.querySelectorAll('[data-mv]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.mv) === i)));
    if (off) { off.hidden = true; loading.hidden = true; }
    stage.hidden = !!im.pending;
    if (wait) wait.hidden = !im.pending;
    if (im.pending) return;
    const regions = spotsFor(im);
    const st = FP.stages();
    spots.innerHTML = Object.entries(regions).map(([id, r]) => {
      const s = st.find((x) => x.id === id);
      return `<button type="button" data-spot="${id}" style="left:${r.x}%;top:${r.y}%;width:${r.w}%;height:${r.h}%" aria-label="${esc(s ? s.name : id)}"></button>`;
    }).join('');
    img.alt = im.label;
    if (img.getAttribute('src') === im.file) { fit(); return; }
    // From another site it takes a moment: no old picture under the new hotspots meanwhile.
    pan.style.visibility = im.remote ? 'hidden' : '';
    if (im.remote) loading.hidden = false;
    img.onload = () => { pan.style.visibility = ''; if (loading) loading.hidden = true; fit(); };
    img.onerror = () => {
      console.warn('[fp] picture not loaded', im.file);
      img.removeAttribute('src'); // asked for again when the tab is opened or the network is back
      if (!im.remote) return;
      loading.hidden = true;
      stage.hidden = true;
      off.hidden = false;
    };
    img.src = im.file;
  }
  addEventListener('online', () => { if (off && !ov.hidden) { if (!off.hidden) show(current); keep(); } });
  let opener = null;
  function open() {
    opener = document.activeElement;
    ov.hidden = false;
    window.FP_LAYER();
    // An image for one day (venue.json "day"), e.g. that day's official timetable: open on the day the board shows.
    const forDay = images.findIndex((im) => im.day === FP.day());
    show(forDay >= 0 ? forDay : current);
    keep();
    ov.querySelector('[data-mv-close]').focus();
  }
  function close() {
    ov.hidden = true;
    pop.hidden = true;
    window.FP_LAYER();
    if (opener && document.contains(opener)) opener.focus();
  }
  btn.addEventListener('click', open);
  ov.addEventListener('click', (e) => {
    if (e.target.closest('[data-mv-close]')) close();
    const tab = e.target.closest('[data-mv]');
    if (tab) show(Number(tab.dataset.mv));
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !ov.hidden) { e.stopPropagation(); close(); } }, true);
  // iOS fires resize halfway through a rotation, with the old height still in place: fit once the stage has its final size.
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (!ov.hidden && stage.clientWidth) fit(); }).observe(stage);
  else addEventListener('resize', () => { if (!ov.hidden) fit(); });
  window.FP_MAP = { open, close, show };
})();
