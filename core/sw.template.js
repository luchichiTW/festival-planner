/* Service worker for one event, scope /<slug>/: the planner, or the lineup page before the timetable is out.
   scripts/build.mjs fills in the __PLACEHOLDERS__.
   - Install: put every file of this version into its own cache, each checked against what the build made. Nothing
     switches until all of it is there. A deploy takes about a minute to reach every server, so a file can still come
     back as the version before: that one is refused and asked for again on the next open. Files that did not change
     are taken from this phone's older copy, and what has arrived is kept, so nothing is downloaded twice.
   - Page (HTML): from this version's cache at once, whatever the network is doing. A version's page never changes,
     so the network has nothing newer to give it; a new deploy is a new sw.js, checked in the background on every
     open, downloaded whole, and switched in later (below). Not cached (the cache was cleared) → the network.
   - The organizer's pictures (venue.json): they stay on the official site. The map page keeps a copy on
     this phone once it is opened (core/map.js); it outlives new versions, and goes when venue.json no longer lists it.
   - Everything else: from this version's cache. Other pages under the scope (artist pages, …) are left to the network.
   - A waiting new version takes over only when the page asks (core/offline.js sends SKIP_WAITING while nobody's
     using it). When the planner replaces the lineup page it is the same sw.js and cache prefix: it takes over the
     same way and clears the lineup page's cache. */
const VERSION = '__VERSION__'; // a new build changes this file, which is how the browser sees a new version
const CACHE = '__CACHE__';
const PREFIX = '__PREFIX__';
const FILES = __FILES__; // file → sha256; null: the page itself
const PICTURES = __PICTURES__; // on the official site
const PICTURE_CACHE = '__PICTURE_CACHE__';
const SHELL = new URL('./', self.location).href;
const SCOPE_PATH = new URL('./', self.location).pathname;

const sha256 = async (buf) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((x) => x.toString(16).padStart(2, '0')).join('');
// Is this response the file of this version? The page is told by the version it carries, not by its hash: Cloudflare
// adds its own markup to HTML on the way, different every time.
async function isThisVersion(res, hash) {
  if (!res || !res.ok) return false;
  const copy = res.clone();
  if (hash === null) return (await copy.text()).includes(`<meta name="fp-build" content="${VERSION}">`);
  return (await sha256(await copy.arrayBuffer())) === hash;
}

async function store(cache, older, file, hash) {
  if (await isThisVersion(await cache.match(file), hash)) return; // arrived in an earlier try
  if (hash !== null) {
    for (const c of older) {
      const kept = await c.match(file);
      if (await isThisVersion(kept, hash)) { await cache.put(file, kept); return; }
    }
  }
  // The page is asked for as a web page, like the browser does: Cloudflare adds its anonymous visit counter only then.
  // Without it the kept copy has no counter, and no open after the first is ever counted.
  const headers = hash === null ? { accept: 'text/html' } : {};
  const res = await fetch(new Request(file, { cache: 'reload', headers }));
  if (!(await isThisVersion(res, hash))) throw new Error(`[fp] ${file} is not version ${VERSION} yet (${res.status})`);
  await cache.put(file, res);
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const keys = (await caches.keys()).filter((k) => k.startsWith(PREFIX) && k !== CACHE);
    const older = await Promise.all(keys.map((k) => caches.open(k)));
    const cache = await caches.open(CACHE);
    // Every file is tried even when one fails: the rest is kept for the next open.
    const tried = await Promise.allSettled(Object.entries(FILES).map(([file, hash]) => store(cache, older, file, hash)));
    const failed = tried.filter((t) => t.status === 'rejected').map((t) => t.reason);
    if (failed.length) {
      console.warn('[fp] this version is not complete yet; tried again on the next open', failed);
      throw failed[0];
    }
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // Only this event's old caches: other events on the same site keep theirs.
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)));
    if (keys.includes(PICTURE_CACHE)) {
      const kept = await caches.open(PICTURE_CACHE);
      await Promise.all((await kept.keys()).filter((r) => !PICTURES.includes(r.url)).map((r) => kept.delete(r)));
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (PICTURES.includes(url.href)) { e.respondWith(picture(req)); return; }
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE_PATH)) return;
  if (req.mode === 'navigate') {
    // Only the app page itself. Other pages under the scope (artist pages, the Claude page) are separate
    // documents: they go to the network as usual and are never answered with the app.
    if (url.pathname === SCOPE_PATH || url.pathname === `${SCOPE_PATH}index.html`) e.respondWith(page(e));
    return;
  }
  e.respondWith(asset(req));
});

async function page(e) {
  const cached = await caches.match(SHELL, { cacheName: CACHE });
  if (!cached) return fetch(e.request);
  // Is there a newer version? Asked while the page is already showing; the browser downloads it in the background.
  e.waitUntil(self.registration.update().catch((err) => console.warn('[fp] update check failed; checked again on the next open', err)));
  return cached;
}

async function picture(req) {
  const kept = await caches.match(req, { cacheName: PICTURE_CACHE, ignoreVary: true });
  return kept || fetch(req);
}

async function asset(req) {
  const hit = await caches.match(req, { cacheName: CACHE, ignoreSearch: true });
  return hit || fetch(req);
}
