// ---- Offline support ----------------------------------------------------------
// Keeps a copy of the app on the device so it opens with no signal.
// - The page itself: fetched fresh when online (waiting at most 2 seconds), so a
//   new release shows straight away; the stored copy is used offline.
// - Scripts, styles, icons, font: stored copy first. Their file names carry a
//   version (ui.js?v=16), so a release that changes a file must bump its ?v=.
const CACHE = 'pouch-tracker-v24';
const PAGE = './';
const SHELL = [
  PAGE,
  'styles.css?v=28',
  'store.js?v=10',
  'model.js?v=20',
  'learn.js?v=10',
  'ui.js?v=41',
  'manifest.webmanifest?v=3',
  'icons/logo.svg?v=3',
  'icons/trail-favicon-32.png',
  'icons/trail-apple-touch-180.png',
  'icons/trail-192.png',
  'icons/trail-512.png',
  'icons/trail-maskable-512.png',
  'icons/trail-monochrome-512.png'
];
// The font is the only file from another site. It is stored too, so the app
// looks the same offline.
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const PAGE_TIMEOUT = 2000;

self.addEventListener('install', e => {
  // cache: 'reload' skips the browser's own cache, so the stored copy is current.
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

// Removes old caches, and files from older releases (ui.js?v=12 once v=5 ships).
self.addEventListener('activate', e => {
  const keep = new Set(SHELL.map(u => new URL(u, location).href));
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('pouch-tracker-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => caches.open(CACHE))
    .then(cache => cache.keys().then(reqs => Promise.all(reqs
      .filter(r => new URL(r.url).origin === location.origin && !keep.has(r.url))
      .map(r => cache.delete(r)))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Only the app itself is a page here. Any other .html goes straight to the network.
  if (e.request.mode === 'navigate') {
    if (/\.html$/.test(url.pathname) && !/\/index\.html$/.test(url.pathname)) return;
    e.respondWith(page());
    return;
  }
  if (url.origin === location.origin || FONT_HOSTS.includes(url.hostname)) e.respondWith(stored(e.request));
});

async function page() {
  const cache = await caches.open(CACHE);
  const fresh = fetch(PAGE, { cache: 'no-cache' }).then(res => {
    if (res.ok) cache.put(PAGE, res.clone());
    return res;
  }).catch(() => null);
  const timeout = new Promise(r => setTimeout(() => r(null), PAGE_TIMEOUT));
  return (await Promise.race([fresh, timeout])) || (await cache.match(PAGE)) || (await fresh) || offline();
}

async function stored(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const res = await fetch(request);
    if (res.ok || res.type === 'opaque') cache.put(request, res.clone());
    return res;
  } catch (e) {
    return offline();
  }
}

function offline() { return new Response('Offline, and this file is not stored yet.', { status: 503 }); }
